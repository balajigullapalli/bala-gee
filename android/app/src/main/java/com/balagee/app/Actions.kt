package com.balagee.app

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import org.json.JSONObject

/**
 * Turns a command from core.js into a real Android action.
 * Returns a replacement reply when the action could not be done as planned, else null.
 */
object Actions {
    private const val TAG = "BalaGee"
    private var notifId = 100

    fun run(ctx: Context, intentName: String, action: JSONObject?, data: JSONObject?): String? {
        val type = action?.optString("type") ?: intentName
        Log.i(TAG, "ACTION type=$type data=$data")
        val d = data ?: JSONObject()
        val label = action?.optString("label") ?: type
        val i: Intent = when (type) {
            "alarm" -> Intent(AlarmClock.ACTION_SET_ALARM)
                .putExtra(AlarmClock.EXTRA_HOUR, d.optInt("hour"))
                .putExtra(AlarmClock.EXTRA_MINUTES, d.optInt("minute"))
                .putExtra(AlarmClock.EXTRA_MESSAGE, d.optString("label", "Bala-Gee"))
                .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            "timer" -> Intent(AlarmClock.ACTION_SET_TIMER)
                .putExtra(AlarmClock.EXTRA_LENGTH, d.optInt("seconds"))
                .putExtra(AlarmClock.EXTRA_MESSAGE, "Bala-Gee timer")
                .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            "call" -> {
                val uri = Uri.parse("tel:" + d.optString("number"))
                if (ctx.checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED)
                    Intent(Intent.ACTION_CALL, uri) else Intent(Intent.ACTION_DIAL, uri)
            }
            "sms" -> Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + d.optString("number")))
                .putExtra("sms_body", d.optString("body"))
            "email" -> Intent(Intent.ACTION_SENDTO, Uri.parse(action?.optString("url") ?: "mailto:"))
            "whatsapp", "open_url" -> Intent(Intent.ACTION_VIEW, Uri.parse(action?.optString("url")))
            "open_app" -> return openApp(ctx, d.optString("app"), action?.optString("url"))
            else -> return null
        }
        return launch(ctx, i, label)
    }

    /** Find an installed app by its spoken name ("open flipkart") and open it. */
    fun openApp(ctx: Context, spoken: String, coreUrl: String?): String? {
        val pm = ctx.packageManager
        val key = norm(spoken)
        val special: Intent? = when (key) {
            "camera" -> Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
            "settings" -> Intent(Settings.ACTION_SETTINGS)
            "clock" -> Intent(AlarmClock.ACTION_SHOW_ALARMS)
            "phone", "dialer" -> Intent(Intent.ACTION_DIAL)
            else -> null
        }
        if (special != null) return launch(ctx, special, "Open " + spoken)

        // 1) package suggested by core.js (YouTube, WhatsApp, ...)
        val pkg = coreUrl?.let { Regex("package=([^;]+)").find(it)?.groupValues?.get(1) }
        pkg?.let { p -> pm.getLaunchIntentForPackage(p)?.let { return launch(ctx, it, "Open " + spoken) } }

        // 2) match the spoken name against every installed app's label
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(main, 0)
        var best: Pair<Int, String>? = null
        for (ri in apps) {
            val labelN = norm(ri.loadLabel(pm).toString())
            if (labelN.isEmpty() || key.isEmpty()) continue
            val score = when {
                labelN == key -> 3
                labelN.startsWith(key) || key.startsWith(labelN) -> 2
                labelN.contains(key) || key.contains(labelN) -> 1
                else -> 0
            }
            if (score > 0 && (best == null || score > best.first)) best = score to ri.activityInfo.packageName
        }
        best?.let { (_, p) -> pm.getLaunchIntentForPackage(p)?.let { return launch(ctx, it, "Open " + spoken) } }

        // 3) web fallback from core.js
        val web = coreUrl?.let { Regex("browser_fallback_url=([^;]+)").find(it)?.groupValues?.get(1) }?.let { Uri.decode(it) }
        if (web != null) return launch(ctx, Intent(Intent.ACTION_VIEW, Uri.parse(web)), "Open " + spoken)
        return "I couldn't find $spoken on your phone."
    }

    private fun norm(s: String) = s.lowercase().replace(Regex("[^a-z0-9]"), "")

    /** Open an activity. From the background Android needs "Display over other apps"; otherwise post a tap-to-finish notification. */
    fun launch(ctx: Context, intent: Intent, label: String): String? {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val canFromBackground = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(ctx) || MainActivity.visible
        if (!canFromBackground) {
            notifyTap(ctx, intent, label)
            return "Tap the notification to finish: $label. To skip this step, allow Display over other apps in the Bala-Gee app."
        }
        return try {
            ctx.startActivity(intent)
            null
        } catch (e: ActivityNotFoundException) {
            "No app on your phone can do that."
        } catch (e: SecurityException) {
            notifyTap(ctx, intent, label)
            "Tap the notification to finish: $label."
        }
    }

    private fun notifyTap(ctx: Context, intent: Intent, label: String) {
        val pi = PendingIntent.getActivity(ctx, notifId, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(ctx, BalaGeeService.CH_ACTIONS)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Bala-Gee")
            .setContentText("Tap to " + label.replaceFirstChar { it.lowercase() })
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(notifId++, n)
    }
}
