package com.dkglabs.visioninspect;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.media.Image;
import android.net.Uri;
import android.net.http.SslError;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.opengl.Matrix;
import android.os.Bundle;
import android.text.InputType;
import android.util.Base64;
import android.util.Log;
import android.util.Size;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;

import com.google.ar.core.ArCoreApk;
import com.google.ar.core.Camera;
import com.google.ar.core.CameraConfig;
import com.google.ar.core.CameraConfigFilter;
import com.google.ar.core.CameraIntrinsics;
import com.google.ar.core.Config;
import com.google.ar.core.Coordinates2d;
import com.google.ar.core.Frame;
import com.google.ar.core.Session;
import com.google.ar.core.TrackingState;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.ShortBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/**
 * Native AR shell for Android: ARCore (world tracking, AUTOFOCUS, factory camera calibration) under the
 * VisionInspect web app. Chrome's WebXR AR mode gives the page no focus control (the camera stays focused far
 * away: a part 20-30 cm from the phone is blurred). Here ARCore runs with continuous autofocus.
 * Contract with the page: frontend/src/tracking/nativeAr.ts (same as the iPhone shell).
 */
public class MainActivity extends Activity implements GLSurfaceView.Renderer {
    private static final String DEFAULT_URL = "https://192.168.1.20:3000";
    private WebView web;
    private GLSurfaceView gl;
    private Session session;
    private long lastStatusMs = 0;
    private static final String TAG = "VisionInspectAR";
    private volatile boolean firstFrameSent = false;
    private long lastTs = 0, lastErrMs = 0;
    private boolean lastTracking = false;

    private void status(String st) {
        final String js = "window.__visionAR && window.__visionAR.status && window.__visionAR.status(" + JSONObject.quote(st) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    /** guide FIX 01 / diagnostics: log and report frame errors to the page, at most once per second */
    private void reportError(String stage, Exception e) {
        long now = System.currentTimeMillis();
        if (now - lastErrMs < 1000) return;
        lastErrMs = now;
        Log.e(TAG, "ARCore " + stage + " failed", e);
        status("ERROR:" + stage + ":" + e.getClass().getSimpleName());
    }
    private volatile boolean camRecovering = false;
    private int camRetries = 0;
    private int sensorDeg = 90;              // camera sensor orientation (deg), read once per session
    private volatile boolean arRunning = false;
    private boolean installRequested = false;
    private int camTex = -1, prog = -1, viewW = 1, viewH = 1;
    private boolean uvReady = false;
    // display blur behind the part: camera pixels deeper than focusFarMm are blurred (mask from ARCore depth)
    private int blurProg = -1, maskTex = -1;
    private ByteBuffer maskBuf;
    private int maskW = 0, maskH = 0;
    private boolean maskValid = false;
    private int maskFrame = 0;
    private volatile float focusFarMm = -1;   // blur OFF unless the page asks for it (guide FIX 02)
    // twin drawn natively in the camera's own GPU frame (no overlay lag): mesh from the page, anchored world pose
    private volatile float[] pendV, pendN, pendE;
    private float[] lastV, lastN, lastE;
    private short[] lastF;
    private volatile short[] pendF;
    private volatile float[] anchorM = null;                   // model matrix (column-major, metres) or null = hidden
    private volatile float twinAlpha = 0.28f;
    private volatile float[] twinCol = {0.18f, 0.44f, 0.88f};
    private int meshProg = -1, lineProg = -1, vbo = -1, nbo = -1, ibo = -1, ebo = -1, triIdx = 0, lineVerts = 0;
    private final float[] viewM = new float[16], projM = new float[16], mvM = new float[16], mvpM = new float[16];   // from the page: far side of the tracked part + margin; 0 = auto
    private final FloatBuffer quad = floats(new float[]{-1, -1, -1, 1, 1, -1, 1, 1});
    private final FloatBuffer uv = floats(new float[8]);
    private final List<int[]> requests = new ArrayList<>();
    private final ExecutorService encoder = Executors.newSingleThreadExecutor();
    private volatile boolean encoding = false;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        gl = new GLSurfaceView(this);
        gl.setPreserveEGLContextOnPause(true);
        gl.setEGLContextClientVersion(2);
        gl.setEGLConfigChooser(8, 8, 8, 8, 16, 0);
        gl.setRenderer(this);
        gl.setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);
        gl.setVisibility(View.GONE);

        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);          // the ARCore camera shows through the page in AR mode
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "VisionARAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) { h.proceed(); }   // self-signed LAN server
            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) askUrl("Server not reachable: " + e.getDescription());
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest r) { runOnUiThread(() -> r.grant(r.getResources())); }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");                            // any CAD file (the page checks the extension)
                try { startActivityForResult(Intent.createChooser(i, "CAD file"), 42); } catch (Exception ex) { fileCallback = null; return false; }
                return true;
            }
        });

        root.addView(gl, new FrameLayout.LayoutParams(-1, -1));
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
        }
        String url = prefs().getString("url", "");
        if (url.isEmpty()) askUrl(null); else web.loadUrl(url);
    }

    private SharedPreferences prefs() { return getSharedPreferences("visioninspect", MODE_PRIVATE); }

    private void askUrl(String message) {
        EditText in = new EditText(this);
        in.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        in.setText(prefs().getString("url", DEFAULT_URL));
        new AlertDialog.Builder(this)
            .setTitle("VisionInspect server")
            .setMessage((message != null ? message + "\n\n" : "") + "Address shown by start_all.bat on the PC (same Wi-Fi)")
            .setView(in)
            .setCancelable(false)
            .setPositiveButton("Connect", (d, w) -> {
                String u = in.getText().toString().trim();
                if (!u.contains("://")) u = "https://" + u;
                prefs().edit().putString("url", u).apply();
                web.loadUrl(u);
            })
            .show();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == 42 && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCallback = null;
        }
    }

    @Override
    public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    // ---------------------------------------------------------------- page -> native

    private class Bridge {
        @JavascriptInterface
        public void postMessage(String json) {
            try {
                JSONObject o = new JSONObject(json);
                String cmd = o.getString("cmd");
                if ("start".equals(cmd)) runOnUiThread(MainActivity.this::startAr);
                else if ("stop".equals(cmd)) runOnUiThread(MainActivity.this::stopAr);
                else if ("focus".equals(cmd)) focusFarMm = (float) o.optDouble("farMm", 0);
                else if ("twin".equals(cmd)) setTwin(o);
                else if ("anchor".equals(cmd)) setAnchor(o);
                else if ("frame".equals(cmd)) synchronized (requests) { requests.add(new int[]{o.getInt("id"), Math.max(64, o.getInt("width"))}); }
            } catch (Exception ignored) { }
        }
    }

    private static ByteBuffer le(String b64) { return ByteBuffer.wrap(Base64.decode(b64, Base64.DEFAULT)).order(ByteOrder.LITTLE_ENDIAN); }

    /** Twin mesh (mm) from the page: vertices, triangle indices, crease segments; normals computed here. */
    private void setTwin(JSONObject o) throws Exception {
        FloatBuffer vb = le(o.getString("v")).asFloatBuffer();
        float[] v = new float[vb.remaining()]; vb.get(v);
        for (int i = 0; i < v.length; i++) v[i] /= 1000f;                           // mm -> m (ARCore world)
        java.nio.IntBuffer fb = le(o.getString("f")).asIntBuffer();
        short[] f = new short[fb.remaining()];
        for (int i = 0; i < f.length; i++) f[i] = (short) fb.get(i);
        float[] n = new float[v.length];
        for (int t = 0; t + 2 < f.length; t += 3) {
            int a = (f[t] & 0xFFFF) * 3, b = (f[t + 1] & 0xFFFF) * 3, c = (f[t + 2] & 0xFFFF) * 3;
            float ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
            float wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
            float nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
            for (int k : new int[]{a, b, c}) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
        }
        for (int i = 0; i < n.length; i += 3) {
            float l = (float) Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]);
            if (l > 0) { n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
        }
        float[] e = new float[0];
        if (o.has("e")) { FloatBuffer eb = le(o.getString("e")).asFloatBuffer(); e = new float[eb.remaining()]; eb.get(e); for (int i = 0; i < e.length; i++) e[i] /= 1000f; }
        String col = o.optString("color", "#2f6fe0");
        if (col.length() == 7) twinCol = new float[]{Integer.parseInt(col.substring(1, 3), 16) / 255f, Integer.parseInt(col.substring(3, 5), 16) / 255f, Integer.parseInt(col.substring(5, 7), 16) / 255f};
        pendN = n; pendF = f; pendE = e; pendV = v;                                  // pendV last: the GL thread uploads all
    }

    /** Part pose: row-major object(mm) -> AR world(mm) from the page, or null to hide. */
    private void setAnchor(JSONObject o) {
        JSONArray t = o.optJSONArray("T");
        twinAlpha = (float) o.optDouble("alpha", 0.28);
        if (t == null || t.length() != 16) { anchorM = null; return; }
        float[] m = new float[16];
        for (int r = 0; r < 4; r++) for (int c = 0; c < 4; c++) m[c * 4 + r] = (float) t.optDouble(r * 4 + c);
        m[12] /= 1000f; m[13] /= 1000f; m[14] /= 1000f;
        anchorM = m;
    }

    private void startAr() {
        try {
            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
                ended("Camera permission needed: allow it and tap Start AR again");
                return;
            }
            if (session == null && !prepareSession()) { if (!installRequested) ended("AR not available on this phone"); return; }
            try {
                android.hardware.camera2.CameraManager cm = (android.hardware.camera2.CameraManager) getSystemService(CAMERA_SERVICE);
                Integer so = cm.getCameraCharacteristics(session.getCameraConfig().getCameraId()).get(android.hardware.camera2.CameraCharacteristics.SENSOR_ORIENTATION);
                if (so != null) sensorDeg = so;
            } catch (Exception ignored) { }
            firstFrameSent = false; lastTs = 0;
            Log.i(TAG, "NATIVE_RESUME");
            session.resume();
            uvReady = false;
            arRunning = true;
            gl.setVisibility(View.VISIBLE);
            gl.onResume();
        } catch (Exception e) {
            ended(e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    /**
     * Create and configure the ARCore session ahead of Start AR (app start / resume), so starting AR only resumes the
     * camera. false: ARCore is being installed or unavailable (the page is told).
     */
    private boolean prepareSession() {
        if (session != null) return true;
        try {
            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return false;
            if (ArCoreApk.getInstance().requestInstall(this, !installRequested) == ArCoreApk.InstallStatus.INSTALL_REQUESTED) {
                installRequested = true;
                ended("Installing Google Play Services for AR: tap Start AR again afterwards");
                return false;
            }
            Session s = new Session(this);
            CameraConfig best = pickCameraConfig(s);
            if (best != null) s.setCameraConfig(best);
            Config cfg = new Config(s);
            cfg.setFocusMode(Config.FocusMode.AUTO);                     // sharp part at 15-50 cm
            cfg.setUpdateMode(Config.UpdateMode.LATEST_CAMERA_IMAGE);
            // ARCore depth (ToF sensor where present, else depth-from-motion)
            cfg.setDepthMode(Config.DepthMode.DISABLED);   // RGB-only: no ToF / depth-from-motion (works on every phone)
            s.configure(cfg);
            session = s;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** CPU image ~1280 px wide with the same aspect as the GPU texture (same field of view as the display). */
    private static CameraConfig pickCameraConfig(Session s) {
        CameraConfigFilter f = new CameraConfigFilter(s);
        f.setFacingDirection(CameraConfig.FacingDirection.BACK);
        CameraConfig best = null;
        double bestScore = Double.MAX_VALUE;
        for (CameraConfig c : s.getSupportedCameraConfigs(f)) {
            Size im = c.getImageSize(), tx = c.getTextureSize();
            double aspectErr = Math.abs((double) im.getWidth() / im.getHeight() - (double) tx.getWidth() / tx.getHeight());
            double score = aspectErr * 10000 + Math.abs(im.getWidth() - 1280);
            if (score < bestScore) { bestScore = score; best = c; }
        }
        return best;
    }

    private void stopAr() {
        arRunning = false;
        synchronized (requests) { requests.clear(); }
        if (session != null) session.pause();                           // releases the camera for the page
        gl.onPause();
        gl.setVisibility(View.GONE);
    }

    private void ended(String reason) {
        String js = "window.__visionAR && window.__visionAR.ended(" + JSONObject.quote(reason) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (arRunning) { if (session != null) session.pause(); gl.onPause(); }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
        else if (session == null && !arRunning) gl.postDelayed(this::prepareSession, 1500);   // warm ARCore up off the start
        if (arRunning && session != null) {
            try { session.resume(); gl.onResume(); } catch (Exception e) { arRunning = false; ended("AR could not resume"); }
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        encoder.shutdown();
        if (session != null) session.close();
    }

    // ---------------------------------------------------------------- rendering + ARCore -> page

    @Override
    public void onSurfaceCreated(GL10 unused, EGLConfig config) {
        int[] t = new int[1];
        GLES20.glGenTextures(1, t, 0);
        camTex = t[0];
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, camTex);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        prog = program(
            "attribute vec4 aPos; attribute vec2 aTex; varying vec2 vTex; void main() { gl_Position = aPos; vTex = aTex; }",
            "#extension GL_OES_EGL_image_external : require\nprecision mediump float; varying vec2 vTex; uniform samplerExternalOES uTex;" +
            " void main() { gl_FragColor = texture2D(uTex, vTex); }");
        // background blur: 13-tap disk (two rings) where the depth mask says "behind the part"; the part is never blurred
        blurProg = program(
            "attribute vec4 aPos; attribute vec2 aTex; varying vec2 vTex; void main() { gl_Position = aPos; vTex = aTex; }",
            "#extension GL_OES_EGL_image_external : require\nprecision mediump float; varying vec2 vTex;" +
            " uniform samplerExternalOES uTex; uniform sampler2D uMask; uniform vec2 uR;" +
            " void main() { vec4 c = texture2D(uTex, vTex); float m = texture2D(uMask, vTex).r;" +
            "  if (m < 0.02) { gl_FragColor = c; return; }" +
            "  vec4 s = c; vec2 r = uR;" +
            "  s += texture2D(uTex, vTex + r * vec2(1.0, 0.0)); s += texture2D(uTex, vTex + r * vec2(-1.0, 0.0));" +
            "  s += texture2D(uTex, vTex + r * vec2(0.5, 0.87)); s += texture2D(uTex, vTex + r * vec2(-0.5, 0.87));" +
            "  s += texture2D(uTex, vTex + r * vec2(0.5, -0.87)); s += texture2D(uTex, vTex + r * vec2(-0.5, -0.87));" +
            "  r *= 2.0;" +
            "  s += texture2D(uTex, vTex + r * vec2(0.87, 0.5)); s += texture2D(uTex, vTex + r * vec2(-0.87, 0.5));" +
            "  s += texture2D(uTex, vTex + r * vec2(0.87, -0.5)); s += texture2D(uTex, vTex + r * vec2(-0.87, -0.5));" +
            "  s += texture2D(uTex, vTex + r * vec2(0.0, 1.0)); s += texture2D(uTex, vTex + r * vec2(0.0, -1.0));" +
            "  gl_FragColor = mix(c, s / 13.0, m); }");
        int[] mt = new int[1];
        GLES20.glGenTextures(1, mt, 0);
        maskTex = mt[0];
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, maskTex);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        maskW = 0; maskH = 0; maskValid = false;
        meshProg = program(
            "uniform mat4 uMVP; uniform mat4 uMV; attribute vec3 aPos; attribute vec3 aNor; varying vec3 vN; varying vec3 vV;" +
            " void main() { vec4 p = uMV * vec4(aPos, 1.0); vV = -p.xyz; vN = (uMV * vec4(aNor, 0.0)).xyz; gl_Position = uMVP * vec4(aPos, 1.0); }",
            "precision mediump float; varying vec3 vN; varying vec3 vV; uniform vec3 uCol; uniform float uA;" +
            " void main() { float d = abs(dot(normalize(vN), normalize(vV))); float rim = pow(1.0 - d, 3.0);" +
            "  vec3 c = uCol * (0.45 + 0.55 * d) + vec3(0.22, 1.0, 0.42) * rim; gl_FragColor = vec4(c, clamp(uA + 0.85 * rim, 0.0, 1.0)); }");
        lineProg = program("uniform mat4 uMVP; attribute vec3 aPos; void main() { gl_Position = uMVP * vec4(aPos, 1.0); }",
            "precision mediump float; void main() { gl_FragColor = vec4(0.22, 1.0, 0.42, 0.95); }");
        vbo = -1; triIdx = 0; lineVerts = 0;
        if (pendV == null && lastV != null) { pendN = lastN; pendF = lastF; pendE = lastE; pendV = lastV; }   // GL context recreated
        uvReady = false;
    }

    @Override
    public void onSurfaceChanged(GL10 unused, int w, int h) {
        GLES20.glViewport(0, 0, w, h);
        viewW = w; viewH = h;
        uvReady = false;
    }

    @Override
    public void onDrawFrame(GL10 unused) {
        GLES20.glClearColor(0, 0, 0, 1);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT | GLES20.GL_DEPTH_BUFFER_BIT);
        Session s = session;
        if (!arRunning || s == null) return;
        Frame frame;
        try {
            s.setCameraTextureName(camTex);
            s.setDisplayGeometry(getWindowManager().getDefaultDisplay().getRotation(), viewW, viewH);
            frame = s.update();
            camRetries = 0;
        } catch (com.google.ar.core.exceptions.CameraNotAvailableException e) {
            // the camera is still held (page camera closing, another app): restart the session instead of a black screen
            if (!camRecovering) {
                camRecovering = true;
                final int attempt = ++camRetries;
                runOnUiThread(() -> {
                    try { if (session != null) session.pause(); } catch (Exception ignored) { }
                    gl.postDelayed(() -> {
                        camRecovering = false;
                        if (!arRunning || session == null) return;
                        if (attempt > 8) { arRunning = false; ended("Camera is busy: close other camera apps and tap Start AR again"); return; }
                        try { session.resume(); } catch (Exception ex) { /* retried on the next frame */ }
                    }, 700);
                });
            }
            return;
        } catch (Exception e) {
            reportError("update", e);
            return;
        }
        if (!uvReady || frame.hasDisplayGeometryChanged()) {
            quad.position(0); uv.position(0);
            frame.transformCoordinates2d(Coordinates2d.OPENGL_NORMALIZED_DEVICE_COORDINATES, quad, Coordinates2d.TEXTURE_NORMALIZED, uv);
            uvReady = true;
        }
        long ts = frame.getTimestamp();
        if (ts == 0) return;
        updateBlurMask(frame);
        drawBackground();
        if (!firstFrameSent && ts != lastTs && viewW > 1 && viewH > 1) {     // guide FIX 01: first real camera draw
            firstFrameSent = true;
            Log.i(TAG, "FIRST_FRAME_READY " + viewW + "x" + viewH);
            try {
                CameraIntrinsics ii = frame.getCamera().getImageIntrinsics(), ti = frame.getCamera().getTextureIntrinsics();
                Log.i(TAG, String.format(Locale.US, "INTRINSICS image f=%.1f,%.1f c=%.1f,%.1f %dx%d | texture f=%.1f,%.1f c=%.1f,%.1f %dx%d",
                    ii.getFocalLength()[0], ii.getFocalLength()[1], ii.getPrincipalPoint()[0], ii.getPrincipalPoint()[1], ii.getImageDimensions()[0], ii.getImageDimensions()[1],
                    ti.getFocalLength()[0], ti.getFocalLength()[1], ti.getPrincipalPoint()[0], ti.getPrincipalPoint()[1], ti.getImageDimensions()[0], ti.getImageDimensions()[1]));
            } catch (Exception ignored) { }
            status("FIRST_FRAME_READY");
        }
        lastTs = ts;

        Camera cam = frame.getCamera();
        boolean tracking = cam.getTrackingState() == TrackingState.TRACKING;
        if (tracking != lastTracking) { lastTracking = tracking; Log.i(TAG, "tracking " + cam.getTrackingState() + " " + cam.getTrackingFailureReason()); }
        String base = cameraInfo(cam) + ",\"rot\":" + imageRotation() + ",\"poseValid\":" + tracking;
        if (tracking) {
            drawTwin(cam);
            final String poseJs = "window.__visionAR && window.__visionAR.pose({" + base + "})";
            runOnUiThread(() -> web.evaluateJavascript(poseJs, null));
        } else {
            // guide FIX 03/04: no ARCore pose (initialising, few features) - RGB frames keep flowing to the tracker
            long now = System.currentTimeMillis();
            if (now - lastStatusMs > 400) { lastStatusMs = now; status("INITIALIZING"); }
        }

        int[][] reqs;
        synchronized (requests) {
            if (encoding || requests.isEmpty()) return;
            reqs = requests.toArray(new int[0][]);
            requests.clear();
        }
        final String depthJs = "";                      // RGB-only tracking: depth never sent
        try (Image img = frame.acquireCameraImage()) {
            // the tracker asks for a small image (short side = requested width, 320-560 px): scale down here, on the
            // copy out of the camera image, instead of JPEG + Base64 + bridge-transferring the full 1280x720 frame
            // and shrinking it in the page (field: 0.55 tracked frames/s in AR vs 2.3/s with the page camera)
            int want = 0;
            for (int[] r : reqs) want = Math.max(want, r[1]);
            final long t0 = System.nanoTime();
            final int[] dim = new int[2];
            final byte[] nv21 = toNv21Scaled(img, want, dim);
            final int w = dim[0], h = dim[1];
            final long tCopy = System.nanoTime() - t0;
            encoding = true;
            encoder.execute(() -> {
                try {
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    new YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(new Rect(0, 0, w, h), 80, bos);
                    String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    if (++frameLogN % 20 == 1) Log.i(TAG, String.format(Locale.US, "FRAME %dx%d copy %.1f ms, jpeg+b64 %.1f ms, %d kB",
                        w, h, tCopy / 1e6, (System.nanoTime() - t0 - tCopy) / 1e6, b64.length() / 1024));
                    for (int[] r : reqs) {
                        String js = "window.__visionAR && window.__visionAR.frame({" + base + ",\"id\":" + r[0] + ",\"width\":" + r[1] +
                            ",\"sensorOriented\":true" + depthJs + ",\"jpeg\":\"" + b64 + "\"})";
                        runOnUiThread(() -> web.evaluateJavascript(js, null));
                    }
                } finally {
                    encoding = false;
                }
            });
        } catch (Exception e) {
            synchronized (requests) { for (int[] r : reqs) requests.add(r); }   // image not ready yet: retry next frame
        }
    }

    /**
     * ARCore depth image (aligned with the CPU camera image, sensor orientation) down-sampled to a 96-wide grid of
     * millimetres (0 = no value), as a JSON fragment ,"depth":{"w":..,"h":..,"mm":"<base64 uint16 LE>"}; "" when none.
     */
    private static String depthGrid(Frame frame) {
        try (Image d = frame.acquireDepthImage16Bits()) {
            int w = d.getWidth(), h = d.getHeight();
            Image.Plane p = d.getPlanes()[0];
            ByteBuffer b = p.getBuffer().order(ByteOrder.LITTLE_ENDIAN);
            int rs = p.getRowStride(), ps = p.getPixelStride();
            int gw = Math.min(96, w), gh = Math.max(1, Math.round((float) h * gw / w));
            ByteBuffer out = ByteBuffer.allocate(gw * gh * 2).order(ByteOrder.LITTLE_ENDIAN);
            for (int y = 0; y < gh; y++) {
                int sy = Math.min(h - 1, (int) ((y + 0.5f) * h / gh));
                for (int x = 0; x < gw; x++) {
                    int sx = Math.min(w - 1, (int) ((x + 0.5f) * w / gw));
                    out.putShort(b.getShort(sy * rs + sx * ps));
                }
            }
            return ",\"depth\":{\"w\":" + gw + ",\"h\":" + gh + ",\"mm\":\"" + Base64.encodeToString(out.array(), Base64.NO_WRAP) + "\"}";
        } catch (Exception e) {
            return "";                                                    // depth off / not ready yet
        }
    }

    /** Camera pose (column-major, metres, GL camera of the image readout), CPU image intrinsics and size. */
    /** Clockwise rotation (deg) that turns the sensor image upright for the current display orientation. */
    private int imageRotation() {
        int disp = getWindowManager().getDefaultDisplay().getRotation() * 90;
        return ((sensorDeg - disp) % 360 + 360) % 360;
    }

    private static String cameraInfo(Camera cam) {
        float[] T = new float[16];
        cam.getPose().toMatrix(T, 0);
        CameraIntrinsics k = cam.getImageIntrinsics();
        float[] f = k.getFocalLength(), c = k.getPrincipalPoint();
        int[] d = k.getImageDimensions();
        StringBuilder sb = new StringBuilder("\"T\":[");
        for (int i = 0; i < 16; i++) { if (i > 0) sb.append(','); sb.append(T[i]); }
        sb.append(String.format(Locale.US, "],\"K\":{\"fx\":%f,\"fy\":%f,\"cx\":%f,\"cy\":%f},\"W\":%d,\"H\":%d", f[0], f[1], c[0], c[1], d[0], d[1]));
        return sb.toString();
    }

    /**
     * Blur mask from the ARCore depth image (aligned with the camera image, same normalized texture coordinates):
     * 0 = sharp, up to ~0.9 = blurred, soft 80 mm ramp beyond the far limit. The far limit is the page's (tracked part
     * far side + margin), else the nearest surface in the image centre + 150 mm. No depth value = sharp.
     */
    private void updateBlurMask(Frame frame) {
        if (focusFarMm < 0) { maskValid = false; return; }               // page switched the blur off
        if (maskValid && (++maskFrame % 3) != 0) return;                 // light: the mask is refreshed every 3rd frame
        maskValid = false;
        try (Image d = frame.acquireDepthImage16Bits()) {
            int w = d.getWidth(), h = d.getHeight();
            Image.Plane p = d.getPlanes()[0];
            ByteBuffer b = p.getBuffer().order(ByteOrder.LITTLE_ENDIAN);
            int rs = p.getRowStride(), ps = p.getPixelStride();
            float far = focusFarMm;
            if (far <= 0) {
                // nearest surface in the central 30 % of the image (the user aims at the part): 20th percentile
                int[] hist = new int[64];
                int n = 0;
                for (int y = (int) (h * 0.35); y < h * 0.65; y += 2)
                    for (int x = (int) (w * 0.35); x < w * 0.65; x += 2) {
                        int v = b.getShort(y * rs + x * ps) & 0xFFFF;
                        if (v > 0) { hist[Math.min(63, v / 50)]++; n++; }
                    }
                if (n < 20) return;
                int acc = 0, bin = 0;
                while (bin < 63 && (acc += hist[bin]) < 0.2 * n) bin++;
                far = bin * 50 + 25 + 150;
            }
            int st = Math.max(1, (w + 159) / 160), mw = w / st, mh = h / st;   // mask <= 160 px wide
            if (maskBuf == null || maskW != mw || maskH != mh) {
                maskBuf = ByteBuffer.allocateDirect(mw * mh);
                maskW = mw; maskH = mh;
            }
            maskBuf.position(0);
            for (int y = 0; y < mh; y++)
                for (int x = 0; x < mw; x++) {
                    int v = b.getShort(y * st * rs + x * st * ps) & 0xFFFF;
                    float t = v == 0 ? 0 : Math.max(0, Math.min(1, (v - far) / 80f));
                    maskBuf.put((byte) (int) (t * 230));
                }
            maskBuf.position(0);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, maskTex);
            GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1);
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_LUMINANCE, mw, mh, 0, GLES20.GL_LUMINANCE, GLES20.GL_UNSIGNED_BYTE, maskBuf);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            maskValid = true;
        } catch (Exception e) {
            // depth off / not ready: sharp camera image
        }
    }

    /** The twin at its anchored world pose with this frame's camera: drawn in the same frame as the image. */
    private void drawTwin(Camera cam) {
        float[] v = pendV;
        if (v != null) {
            pendV = null;
            float[] n = pendN, e = pendE; short[] f = pendF;
            lastV = v; lastN = n; lastE = e; lastF = f;
            int[] b = new int[4];
            GLES20.glGenBuffers(4, b, 0);
            vbo = b[0]; nbo = b[1]; ibo = b[2]; ebo = b[3];
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, vbo);
            GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, v.length * 4, floats(v), GLES20.GL_STATIC_DRAW);
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, nbo);
            GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, n.length * 4, floats(n), GLES20.GL_STATIC_DRAW);
            ShortBuffer sb = ByteBuffer.allocateDirect(f.length * 2).order(ByteOrder.nativeOrder()).asShortBuffer();
            sb.put(f).position(0);
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, ibo);
            GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, f.length * 2, sb, GLES20.GL_STATIC_DRAW);
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, ebo);
            if (e.length > 0) GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, e.length * 4, floats(e), GLES20.GL_STATIC_DRAW);
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0);
            GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, 0);
            triIdx = f.length; lineVerts = e.length / 3;
        }
        float[] model = anchorM;
        if (model == null || vbo < 0 || triIdx == 0) return;
        cam.getViewMatrix(viewM, 0);
        cam.getProjectionMatrix(projM, 0, 0.01f, 100f);
        Matrix.multiplyMM(mvM, 0, viewM, 0, model, 0);
        Matrix.multiplyMM(mvpM, 0, projM, 0, mvM, 0);
        GLES20.glClear(GLES20.GL_DEPTH_BUFFER_BIT);
        GLES20.glEnable(GLES20.GL_DEPTH_TEST);
        GLES20.glDepthFunc(GLES20.GL_LEQUAL);
        GLES20.glEnable(GLES20.GL_POLYGON_OFFSET_FILL);
        GLES20.glPolygonOffset(1f, 1f);
        GLES20.glUseProgram(meshProg);
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(meshProg, "uMVP"), 1, false, mvpM, 0);
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(meshProg, "uMV"), 1, false, mvM, 0);
        float[] col = twinCol;
        GLES20.glUniform3f(GLES20.glGetUniformLocation(meshProg, "uCol"), col[0], col[1], col[2]);
        GLES20.glUniform1f(GLES20.glGetUniformLocation(meshProg, "uA"), twinAlpha);
        int aPos = GLES20.glGetAttribLocation(meshProg, "aPos"), aNor = GLES20.glGetAttribLocation(meshProg, "aNor");
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, vbo);
        GLES20.glVertexAttribPointer(aPos, 3, GLES20.GL_FLOAT, false, 0, 0);
        GLES20.glEnableVertexAttribArray(aPos);
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, nbo);
        GLES20.glVertexAttribPointer(aNor, 3, GLES20.GL_FLOAT, false, 0, 0);
        GLES20.glEnableVertexAttribArray(aNor);
        GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, ibo);
        // depth pre-pass (only the front surface is shaded), then the translucent twin with its bright rim outline
        GLES20.glColorMask(false, false, false, false);
        GLES20.glDrawElements(GLES20.GL_TRIANGLES, triIdx, GLES20.GL_UNSIGNED_SHORT, 0);
        GLES20.glColorMask(true, true, true, true);
        GLES20.glEnable(GLES20.GL_BLEND);
        GLES20.glBlendFunc(GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA);
        GLES20.glDrawElements(GLES20.GL_TRIANGLES, triIdx, GLES20.GL_UNSIGNED_SHORT, 0);
        GLES20.glDisableVertexAttribArray(aNor);
        GLES20.glDisableVertexAttribArray(aPos);
        GLES20.glDisable(GLES20.GL_POLYGON_OFFSET_FILL);
        if (lineVerts > 0) {
            GLES20.glUseProgram(lineProg);
            GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(lineProg, "uMVP"), 1, false, mvpM, 0);
            int lp = GLES20.glGetAttribLocation(lineProg, "aPos");
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, ebo);
            GLES20.glVertexAttribPointer(lp, 3, GLES20.GL_FLOAT, false, 0, 0);
            GLES20.glEnableVertexAttribArray(lp);
            GLES20.glLineWidth(3f);
            GLES20.glDrawArrays(GLES20.GL_LINES, 0, lineVerts);
            GLES20.glDisableVertexAttribArray(lp);
        }
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0);
        GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, 0);
        GLES20.glDisable(GLES20.GL_BLEND);
        GLES20.glDisable(GLES20.GL_DEPTH_TEST);
    }

    private void drawBackground() {
        GLES20.glDisable(GLES20.GL_DEPTH_TEST);
        int pr = maskValid && blurProg > 0 ? blurProg : prog;
        GLES20.glUseProgram(pr);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, camTex);
        GLES20.glUniform1i(GLES20.glGetUniformLocation(pr, "uTex"), 0);
        if (pr == blurProg) {
            GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, maskTex);
            GLES20.glUniform1i(GLES20.glGetUniformLocation(pr, "uMask"), 1);
            float rx = 0.006f, ry = rx * 4f / 3f;                                   // ~isotropic on a 4:3 sensor
            GLES20.glUniform2f(GLES20.glGetUniformLocation(pr, "uR"), rx, ry);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        }
        int aPos = GLES20.glGetAttribLocation(pr, "aPos"), aTex = GLES20.glGetAttribLocation(pr, "aTex");
        quad.position(0); uv.position(0);
        GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, quad);
        GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 0, uv);
        GLES20.glEnableVertexAttribArray(aPos);
        GLES20.glEnableVertexAttribArray(aTex);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        GLES20.glDisableVertexAttribArray(aPos);
        GLES20.glDisableVertexAttribArray(aTex);
    }

    // ---------------------------------------------------------------- helpers

    private static FloatBuffer floats(float[] v) {
        FloatBuffer b = ByteBuffer.allocateDirect(v.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        b.put(v).position(0);
        return b;
    }

    private static int program(String vs, String fs) {
        int p = GLES20.glCreateProgram();
        GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, vs));
        GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, fs));
        GLES20.glLinkProgram(p);
        return p;
    }

    private static int shader(int type, String src) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, src);
        GLES20.glCompileShader(s);
        return s;
    }

    private int frameLogN = 0;

    /**
     * YUV_420_888 camera image -> NV21 scaled so its short side is about `shortSide` px (aspect kept, even sizes).
     * Luma: 2x2 average around the source sample (anti-aliased edges for the tracker); chroma: nearest sample.
     * shortSide <= 0 or no reduction needed: full resolution.
     */
    private static byte[] toNv21Scaled(Image img, int shortSide, int[] dim) {
        int w = img.getWidth(), h = img.getHeight();
        float k = shortSide > 0 ? (float) shortSide / Math.min(w, h) : 1f;
        if (k > 0.9f) { dim[0] = w; dim[1] = h; return toNv21(img); }
        int tw = Math.max(2, Math.round(w * k) & ~1), th = Math.max(2, Math.round(h * k) & ~1);
        float sx = (float) w / tw, sy = (float) h / th;
        byte[] out = new byte[tw * th * 3 / 2];
        Image.Plane[] p = img.getPlanes();
        ByteBuffer y = p[0].getBuffer();
        int ys = p[0].getRowStride(), yps = p[0].getPixelStride();
        int pos = 0;
        for (int r = 0; r < th; r++) {
            int y0 = Math.min(h - 2, (int) (r * sy + 0.5f * (sy - 1)));
            int row0 = y0 * ys, row1 = (y0 + 1) * ys;
            for (int c = 0; c < tw; c++) {
                int x0 = Math.min(w - 2, (int) (c * sx + 0.5f * (sx - 1))) * yps;
                int s4 = (y.get(row0 + x0) & 0xff) + (y.get(row0 + x0 + yps) & 0xff) + (y.get(row1 + x0) & 0xff) + (y.get(row1 + x0 + yps) & 0xff);
                out[pos++] = (byte) (s4 >> 2);
            }
        }
        ByteBuffer u = p[1].getBuffer(), v = p[2].getBuffer();
        int us = p[1].getRowStride(), ups = p[1].getPixelStride(), vs = p[2].getRowStride(), vps = p[2].getPixelStride();
        int cw = w / 2, ch = h / 2;
        for (int r = 0; r < th / 2; r++) {
            int sr = Math.min(ch - 1, (int) ((r + 0.5f) * sy));
            for (int c = 0; c < tw / 2; c++) {
                int sc = Math.min(cw - 1, (int) ((c + 0.5f) * sx));
                out[pos++] = v.get(sr * vs + sc * vps);
                out[pos++] = u.get(sr * us + sc * ups);
            }
        }
        dim[0] = tw; dim[1] = th;
        return out;
    }

    /** YUV_420_888 camera image -> NV21 (Y plane, then interleaved V/U). */
    private static byte[] toNv21(Image img) {
        int w = img.getWidth(), h = img.getHeight();
        byte[] out = new byte[w * h * 3 / 2];
        Image.Plane[] p = img.getPlanes();
        ByteBuffer y = p[0].getBuffer();
        int ys = p[0].getRowStride(), pos = 0;
        for (int r = 0; r < h; r++) { y.position(r * ys); y.get(out, pos, w); pos += w; }
        ByteBuffer u = p[1].getBuffer(), v = p[2].getBuffer();
        int us = p[1].getRowStride(), ups = p[1].getPixelStride(), vs = p[2].getRowStride(), vps = p[2].getPixelStride();
        for (int r = 0; r < h / 2; r++) {
            for (int c = 0; c < w / 2; c++) {
                out[pos++] = v.get(r * vs + c * vps);
                out[pos++] = u.get(r * us + c * ups);
            }
        }
        return out;
    }
}
