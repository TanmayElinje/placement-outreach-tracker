package org.outreach.tracker

import android.app.Activity
import android.Manifest
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject

// The tracker's own website in a WebView: every screen is the website's, so a website update needs no new APK.
// The app adds only what a WebView can't do by itself: pick screenshots, take screenshots shared from the gallery,
// save CSVs, print, the back button, and the officer's notifications (NoticeJob).
// Two addresses: Shavak's, used whenever the phone can reach it (the office Wi-Fi), and the Cloudflare one for
// everywhere else (README "Use the tracker from outside the office"). Each is its own website, with its own login.
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var picked: ValueCallback<Array<Uri>>? = null
    private val shared = mutableListOf<JSONObject>()  // shared screenshots, until the Upload page takes them
    private val prefs by lazy { getSharedPreferences("app", MODE_PRIVATE) }
    private var base = ""        // the address in use now
    private var retried = false  // the other address was tried after this one failed

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true  // the website keeps list filters in sessionStorage
        web.addJavascriptInterface(Bridge(), "Android")
        web.webViewClient = object : WebViewClient() {
            // Links to other sites (LinkedIn searches and profiles) open in the phone's browser or LinkedIn app.
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                if (addresses(prefs).any { Uri.parse(it).host == req.url.host }) return false
                startActivity(Intent(Intent.ACTION_VIEW, req.url))
                return true
            }
            override fun onPageFinished(view: WebView, url: String) = offerShared()
            override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
                if (!req.isForMainFrame) return
                if (!retried && addresses(prefs).size > 1) { retried = true; open("", skip = base) }
                else askAddress("Couldn't open ${req.url}. Check the addresses, and that the phone is online.")
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picked?.onReceiveValue(null)
                picked = callback
                startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE), 1)
                return true
            }
        }
        keepShared(intent)
        when {
            state != null -> web.restoreState(state).also { base = addresses(prefs).firstOrNull() ?: "" }
            addresses(prefs).isNotEmpty() -> open(linkOf(intent))
            else -> askAddress(null)
        }
    }

    // Shavak's address if the phone can reach it just now, else the one for outside; then that page.
    private fun open(link: String, skip: String? = null) {
        val all = addresses(prefs).filter { it != skip }
        if (all.isEmpty()) return askAddress(null)
        Thread {
            val pick = if (all.size == 1) all[0] else all.firstOrNull { reachable(it) } ?: all.last()
            runOnUiThread { base = pick; web.loadUrl("$pick/" + if (link.isEmpty()) "" else "#/$link") }
        }.start()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        keepShared(intent)
        if (web.url != null) offerShared()
        linkOf(intent).takeIf { it.isNotEmpty() && web.url != null }?.let { web.evaluateJavascript("location.hash = '/$it'", null) }
    }

    // A tapped notification's page, e.g. "today" (only plain page names, as it goes into the address).
    private fun linkOf(intent: Intent) = intent.getStringExtra("link")?.takeIf { it.matches(Regex("[a-z0-9/]+")) } ?: ""

    // Read shared screenshots right away (permission to read them can end with the share).
    @Suppress("DEPRECATION")
    private fun keepShared(intent: Intent) {
        val uris = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> return
        }
        for (uri in uris) {
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
            val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "screenshot"
            synchronized(shared) {
                shared += JSONObject().put("name", name).put("type", contentResolver.getType(uri) ?: "image/png")
                    .put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
            }
        }
    }

    // Opens the Upload page, which takes them (Upload.tsx). Signed out: it does so after signing in.
    private fun offerShared() {
        if (synchronized(shared) { shared.isNotEmpty() })
            web.evaluateJavascript("location.hash = 'upload'; dispatchEvent(new Event('shared'))", null)
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        web.saveState(state)
    }

    @Deprecated("Activity.onBackPressed is fine for a plain Activity")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    @Deprecated("Activity.onActivityResult is fine for a plain Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val clip = data?.clipData
        val uris = when {
            resultCode != RESULT_OK || data == null -> null
            clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
            else -> data.data?.let { arrayOf(it) }
        }
        picked?.onReceiveValue(uris)
        picked = null
    }

    // Asked on first launch, and again whenever the tracker can't be reached (so an address can be put right).
    private fun askAddress(problem: String?) {
        val office = EditText(this).apply { setText(prefs.getString("url", "http://")); hint = "Office: http://192.168.1.20:8080" }
        val away = EditText(this).apply { setText(prefs.getString("away", "")); hint = "Outside (optional): https://….pages.dev" }
        val boxes = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 8, 48, 0)
            addView(office); addView(away)
        }
        AlertDialog.Builder(this)
            .setTitle("Tracker addresses")
            .setMessage(problem ?: "In the office, the address you open the tracker at in a browser. Outside the office, its Cloudflare address, if it has one.")
            .setView(boxes)
            .setCancelable(false)
            .setPositiveButton("Open") { _, _ ->
                prefs.edit().putString("url", office.text.toString().trim()).putString("away", away.text.toString().trim()).apply()
                retried = false
                open("")
            }
            .show()
    }

    // Called by the website (frontend/src/api.ts) as window.Android.
    inner class Bridge {
        @JavascriptInterface
        fun saveCsv(name: String, text: String) {
            val file = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, "text/csv")
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, file)
            uri?.let { contentResolver.openOutputStream(it) }?.use { it.write(("\uFEFF" + text).toByteArray()) }  // BOM for Excel
            runOnUiThread {
                Toast.makeText(this@MainActivity, if (uri != null) "Saved $name in Downloads" else "Couldn't save $name", Toast.LENGTH_LONG).show()
            }
        }

        @JavascriptInterface
        fun takeShared(): String = synchronized(shared) { JSONArray(shared).toString().also { shared.clear() } }

        // The officer is signed in (App.tsx): check for notices every 15 minutes. Empty key: logged out, stop.
        @JavascriptInterface
        fun setAppKey(key: String, after: Int) {
            if (key.isEmpty()) {
                prefs.edit().remove("key").apply()
                NoticeJob.stop(this@MainActivity)
                return
            }
            if (prefs.getString("key", null) != key) prefs.edit().putString("key", key).putInt("after", after).apply()
            NoticeJob.start(this@MainActivity)
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                runOnUiThread { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 2) }
        }

        @JavascriptInterface
        fun print() = runOnUiThread {
            getSystemService(PrintManager::class.java)
                .print("Outreach report", web.createPrintDocumentAdapter("Outreach report"), PrintAttributes.Builder().build())
        }
    }
}
