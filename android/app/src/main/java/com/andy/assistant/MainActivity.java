package com.andy.assistant;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleShareIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    @SuppressWarnings("deprecation")
    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        Uri dataUri = intent.getData();

        if (Intent.ACTION_VIEW.equals(action) && dataUri != null && "andy".equals(dataUri.getScheme())) {
            if ("voice".equals(dataUri.getHost()) && getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().postDelayed(() -> {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('andy-open-voice'));", null);
                    }
                }, 900);
            }
            return;
        }

        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action) || type == null) return;

        try {
            JSONObject detail = new JSONObject();
            if ("text/plain".equals(type)) {
                String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
                if (sharedText == null || sharedText.isEmpty()) return;
                detail.put("name", "shared-text.txt");
                detail.put("text", sharedText);
            } else if (type.startsWith("image/")) {
                Uri imageUri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (imageUri == null) return;
                InputStream in = getContentResolver().openInputStream(imageUri);
                if (in == null) return;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                while ((n = in.read(buf)) > 0 && total < 4 * 1024 * 1024) {
                    baos.write(buf, 0, n);
                    total += n;
                }
                in.close();
                String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                detail.put("name", "shared-image.png");
                detail.put("imageDataUrl", "data:" + type + ";base64," + b64);
            } else {
                return;
            }

            final String js = "window.dispatchEvent(new CustomEvent('andy-shared-content', { detail: "
                    + detail.toString() + " }));";
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().postDelayed(() -> {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(js, null);
                    }
                }, 900);
            }
        } catch (Exception ignored) {
            // Non-fatal if shared URI cannot be read
        }
    }
}
