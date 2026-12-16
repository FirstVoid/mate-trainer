package io.github.firstvoid.matetrainer;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Показывает сайт тренажёра. Прогресс лежит в данных приложения, а не браузера. */
public class MainActivity extends Activity {
    private static final String HOST = "firstvoid.github.io";
    private static final String PATH = "/mate-trainer/";
    private static final String HOME = "https://" + HOST + PATH;
    private static final int PICK_FILE = 1;
    private static final int SAVE_FILE = 2;

    private FrameLayout root;
    private WebView web;
    private View offline;
    private ValueCallback<Uri[]> pickCallback;
    private String textToSave;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        offline = createOfflineView();
        setContentView(root);
        openSite(state);
    }

    private void openSite(Bundle state) {
        web = createWebView();
        root.removeAllViews();
        root.addView(web, matchParent());
        root.addView(offline, matchParent());
        offline.setVisibility(View.GONE);
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    private static ViewGroup.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private static boolean isOurs(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
                && uri.getPath() != null && uri.getPath().startsWith(PATH);
    }

    private WebView createWebView() {
        WebView view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        // Мост доступен только нашему сайту: чужие адреса открываются в браузере.
        view.addJavascriptInterface(new Bridge(), "MateTrainerApp");
        view.setWebViewClient(new Client());
        view.setWebChromeClient(new Chrome());
        return view;
    }

    private View createOfflineView() {
        int space = Math.round(24 * getResources().getDisplayMetrics().density);
        TextView text = new TextView(this);
        text.setText(R.string.offline);
        text.setTextSize(18);
        text.setTextColor(Color.rgb(28, 31, 29));
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, 0, 0, space);
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setAllCaps(false);
        retry.setOnClickListener(v -> {
            offline.setVisibility(View.GONE);
            web.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
            web.loadUrl(HOME);
        });
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(space, space, space, space);
        box.setBackgroundColor(Color.WHITE);
        box.setClickable(true);
        LinearLayout.LayoutParams wrap = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        box.addView(text, wrap);
        box.addView(retry, new LinearLayout.LayoutParams(wrap));
        return box;
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (isOurs(uri)) return false;
            if ("https".equals(uri.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException e) {
                    toast(R.string.no_app);
                }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            WebSettings settings = view.getSettings();
            if (settings.getCacheMode() == WebSettings.LOAD_DEFAULT) {
                // Нет сети: пробуем то, что уже открывали раньше.
                settings.setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                String url = request.getUrl().toString();
                view.post(() -> view.loadUrl(url));
            } else {
                offline.setVisibility(View.VISIBLE);
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            root.removeView(view);
            view.destroy();
            openSite(null);
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(R.string.ok, null)
                    .setOnDismissListener(d -> result.confirm()).show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(R.string.yes, (d, which) -> result.confirm())
                    .setNegativeButton(R.string.cancel, (d, which) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pickCallback != null) pickCallback.onReceiveValue(null);
            pickCallback = callback;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            if (!launch(intent, PICK_FILE)) {
                pickCallback = null;
                return false;
            }
            return true;
        }
    }

    /** Вызывается страницей «Статистика»: WebView сам не умеет сохранять файлы. */
    private final class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String text) {
            runOnUiThread(() -> {
                textToSave = text;
                launch(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                        .putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
            });
        }
    }

    private boolean launch(Intent intent, int code) {
        try {
            startActivityForResult(intent, code);
            return true;
        } catch (ActivityNotFoundException e) {
            toast(R.string.no_app);
            return false;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == PICK_FILE && pickCallback != null) {
            pickCallback.onReceiveValue(uri == null ? null : new Uri[] {uri});
            pickCallback = null;
        } else if (code == SAVE_FILE && uri != null) {
            if (textToSave == null) {       // система перезапустила приложение, пока выбирали место
                toast(R.string.save_failed);
                return;
            }
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                out.write(textToSave.getBytes(StandardCharsets.UTF_8));
                toast(R.string.saved);
            } catch (Exception e) {
                toast(R.string.save_failed);
            }
            textToSave = null;
        }
    }

    private void toast(int text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    public void onBackPressed() {
        if (offline.getVisibility() != View.VISIBLE && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }
}
