package com.spiderman.social;

import android.app.Activity;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ScreenshotProtection")
public class ScreenshotProtectionPlugin extends Plugin {
    @PluginMethod
    public void setEnabled(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final Activity activity = getActivity();
        if (activity == null) {
            JSObject res = new JSObject();
            res.put("enabled", false);
            res.put("supported", false);
            call.resolve(res);
            return;
        }

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (window != null) {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            }
            JSObject res = new JSObject();
            res.put("enabled", enabled);
            res.put("supported", window != null);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void isEnabled(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            JSObject res = new JSObject();
            res.put("enabled", false);
            res.put("supported", false);
            call.resolve(res);
            return;
        }

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            boolean secure = false;
            if (window != null) {
                secure = (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
            }
            JSObject res = new JSObject();
            res.put("enabled", secure);
            res.put("supported", window != null);
            call.resolve(res);
        });
    }
}
