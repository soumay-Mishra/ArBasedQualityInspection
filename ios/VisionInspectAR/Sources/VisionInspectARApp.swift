import SwiftUI

@main
struct VisionInspectARApp: App {
    var body: some Scene {
        WindowGroup { RootView() }
    }
}

/// First launch: the address of the PC running start_all.bat (e.g. https://192.168.1.20:3000). Then the app.
struct RootView: View {
    @AppStorage("serverURL") private var serverURL = ""
    @State private var editing = false

    var body: some View {
        if let url = URL(string: serverURL), !serverURL.isEmpty, !editing {
            ZStack(alignment: .bottomLeading) {
                ARWebView(url: url).ignoresSafeArea()
                Button { editing = true } label: {
                    Image(systemName: "gearshape").font(.system(size: 14)).padding(8)
                        .background(.black.opacity(0.35)).clipShape(Circle())
                }
                .foregroundColor(.white.opacity(0.7)).padding(10)
            }
            .statusBarHidden(true)
        } else {
            SettingsView(serverURL: $serverURL) { editing = false }
        }
    }
}

struct SettingsView: View {
    @Binding var serverURL: String
    var done: () -> Void
    @State private var text = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("VisionInspect AR").font(.title2).bold()
            Text("Server address (shown by start_all.bat on the PC, same Wi-Fi)").font(.footnote).foregroundColor(.secondary)
            TextField("https://192.168.1.20:3000", text: $text)
                .textFieldStyle(.roundedBorder).keyboardType(.URL).autocapitalization(.none).disableAutocorrection(true)
            Button("Connect") {
                var t = text.trimmingCharacters(in: .whitespaces)
                if !t.isEmpty && !t.contains("://") { t = "https://" + t }
                serverURL = t
                done()
            }
            .buttonStyle(.borderedProminent).disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
            Spacer()
        }
        .padding(24)
        .onAppear { text = serverURL }
    }
}

struct ARWebView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> ARWebController { ARWebController(url: url) }
    func updateUIViewController(_ vc: ARWebController, context: Context) {}
}
