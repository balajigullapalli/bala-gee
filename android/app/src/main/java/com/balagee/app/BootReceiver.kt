package com.balagee.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * After the phone restarts, Android does not allow apps to switch the microphone on by themselves.
 * So we post a notification: one tap and Bala-Gee is listening again.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(BalaGeeService.CH_ACTIONS, "Bala-Gee actions", NotificationManager.IMPORTANCE_HIGH))
        val pi = PendingIntent.getActivity(ctx, 9, Intent(ctx, MainActivity::class.java).putExtra("autostart", true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        nm.notify(9, Notification.Builder(ctx, BalaGeeService.CH_ACTIONS)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Bala-Gee")
            .setContentText("Phone restarted — tap to start listening for “Hey Balagee”")
            .setContentIntent(pi).setAutoCancel(true).build())
    }
}
