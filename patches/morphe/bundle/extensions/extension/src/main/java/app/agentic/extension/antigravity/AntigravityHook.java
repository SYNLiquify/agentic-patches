package app.agentic.extension.antigravity;

import android.app.Application;
import android.util.Log;

@SuppressWarnings("unused")
public final class AntigravityHook {
    private static final String TAG = "AgenticAntigravity";

    private AntigravityHook() {}

    public static void onApplicationCreate(Application app) {
        if (app == null) {
            Log.i(TAG, "Hook active (Application was null)");
            return;
        }
        Log.i(
            TAG,
            "Hook active in package=" + app.getPackageName() + " class=" + app.getClass().getName()
        );
    }
}
