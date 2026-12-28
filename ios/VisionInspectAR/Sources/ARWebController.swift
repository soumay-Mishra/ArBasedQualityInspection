import ARKit
import CoreImage
import UIKit
import WebKit

/// Native AR shell for iPhone / iPad: ARKit world tracking under the VisionInspect web app.
///
/// ARKit tracks the phone in the room (VIO / SLAM), the web app's model tracker registers the part on ARKit's camera
/// images, and the twin is anchored in the room: it stays on the part while the phone moves, also when the part
/// leaves the view and comes back. Contract with the page: frontend/src/tracking/nativeAr.ts.
final class ARWebController: UIViewController, ARSessionDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private let url: URL
    private let sceneView = ARSCNView()
    private var web: WKWebView!
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let encodeQueue = DispatchQueue(label: "visionar.frames", qos: .userInitiated)
    private var requests: [(id: Int, width: Int)] = []
    private var running = false
    private var encoding = false

    init(url: URL) {
        self.url = url
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        sceneView.frame = view.bounds
        sceneView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        sceneView.isHidden = true
        sceneView.session.delegate = self
        sceneView.automaticallyUpdatesLighting = false

        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.add(self, name: "visionAR")
        web = WKWebView(frame: view.bounds, configuration: cfg)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false                       // the ARKit camera shows through the page in AR mode
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.navigationDelegate = self
        web.uiDelegate = self

        view.addSubview(sceneView)
        view.addSubview(web)
        web.load(URLRequest(url: url))
    }

    override var prefersStatusBarHidden: Bool { true }

    // MARK: page -> native

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "start": startAR()
        case "stop": stopAR()
        case "frame":
            if let id = (body["id"] as? NSNumber)?.intValue, let w = (body["width"] as? NSNumber)?.intValue {
                requests.append((id, max(64, w)))
            }
        default: break
        }
    }

    private func startAR() {
        guard ARWorldTrackingConfiguration.isSupported else { send("ended", ["reason": "ARKit world tracking not supported"]); return }
        let cfg = ARWorldTrackingConfiguration()
        cfg.isAutoFocusEnabled = true
        cfg.worldAlignment = .gravity
        sceneView.isHidden = false
        sceneView.session.run(cfg, options: [.resetTracking, .removeExistingAnchors])
        running = true
    }

    private func stopAR() {
        running = false
        requests.removeAll()
        sceneView.session.pause()
        sceneView.isHidden = true
    }

    // MARK: ARKit -> page

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard running else { return }
        let base = Self.cameraInfo(frame)
        send("pose", base)
        guard !encoding, !requests.isEmpty else { return }
        let reqs = requests
        requests.removeAll()
        encoding = true
        let pixels = frame.capturedImage          // released as soon as the JPEGs are encoded
        encodeQueue.async { [weak self] in
            guard let self else { return }
            let upright = CIImage(cvPixelBuffer: pixels).oriented(.right)       // landscape sensor -> portrait
            let img = upright.transformed(by: CGAffineTransform(translationX: -upright.extent.minX, y: -upright.extent.minY))
            for r in reqs {
                let s = CGFloat(r.width) / img.extent.width
                let scaled = img.transformed(by: CGAffineTransform(scaleX: s, y: s))
                guard let jpeg = self.ciContext.jpegRepresentation(
                    of: scaled, colorSpace: CGColorSpaceCreateDeviceRGB(),
                    options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.85]) else { continue }
                var msg = base
                msg["id"] = r.id
                msg["jpeg"] = jpeg.base64EncodedString()
                DispatchQueue.main.async { self.send("frame", msg) }
            }
            DispatchQueue.main.async { self.encoding = false }
        }
    }

    func sessionWasInterrupted(_ session: ARSession) { send("ended", ["reason": "interrupted"]); stopAR() }
    func session(_ session: ARSession, didFailWithError error: Error) { send("ended", ["reason": error.localizedDescription]); stopAR() }

    /// camera.transform (column-major, metres, GL camera), sensor intrinsics and sensor image size.
    private static func cameraInfo(_ frame: ARFrame) -> [String: Any] {
        let cam = frame.camera
        var T: [Double] = []
        for c in 0..<4 { for r in 0..<4 { T.append(Double(cam.transform[c][r])) } }
        let k = cam.intrinsics
        return ["T": T,
                "K": ["fx": Double(k[0][0]), "fy": Double(k[1][1]), "cx": Double(k[2][0]), "cy": Double(k[2][1])],
                "W": Double(cam.imageResolution.width), "H": Double(cam.imageResolution.height)]
    }

    private func send(_ fn: String, _ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__visionAR && window.__visionAR.\(fn)(\(json))", completionHandler: nil)
    }

    // MARK: web view

    /// The PC server uses a self-signed certificate on the local network (start_all.bat).
    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = challenge.protectionSpace.serverTrust {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }

    /// Camera for the non-AR mode (getUserMedia) without a second permission prompt.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { showLoadError(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { showLoadError(error) }

    private func showLoadError(_ error: Error) {
        let html = "<body style='background:#111;color:#eee;font:16px -apple-system;padding:40px'>" +
            "<h3>Server not reachable</h3><p>\(url.absoluteString)</p><p>\(error.localizedDescription)</p>" +
            "<p>Start start_all.bat on the PC (same Wi-Fi) and reopen the app, or change the address in Settings.</p></body>"
        web.loadHTMLString(html, baseURL: nil)
    }
}
