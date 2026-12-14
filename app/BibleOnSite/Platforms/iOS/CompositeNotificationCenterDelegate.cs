#if IOS && !DISABLE_PUSH
using Plugin.Firebase.CloudMessaging;
using Plugin.LocalNotification;
using UserNotifications;

namespace BibleOnSite.Services;

/// <summary>
/// Single iOS notification-center delegate for the two notification lanes.
/// Plugin-local requests keep Plugin.LocalNotification's scheduling/tap handling;
/// everything else is a Firebase remote notification and is forwarded to the
/// Firebase messaging implementation. UNUserNotificationCenter accepts only one
/// delegate, so installing the local plugin must not replace the FCM lane.
/// </summary>
internal sealed class CompositeNotificationCenterDelegate : Plugin.LocalNotification.Platforms.UserNotificationCenterDelegate
{
    public override void DidReceiveNotificationResponse(
        UNUserNotificationCenter center,
        UNNotificationResponse response,
        Action completionHandler)
    {
        if (LocalNotificationCenter.GetRequest(response.Notification.Request.Content) is not null)
        {
            base.DidReceiveNotificationResponse(center, response, completionHandler);
            return;
        }
        ((FirebaseCloudMessagingImplementation)CrossFirebaseCloudMessaging.Current)
            .DidReceiveNotificationResponse(center, response, completionHandler);
    }

    public override void WillPresentNotification(
        UNUserNotificationCenter center,
        UNNotification notification,
        Action<UNNotificationPresentationOptions> completionHandler)
    {
        if (LocalNotificationCenter.GetRequest(notification.Request.Content) is not null)
        {
            base.WillPresentNotification(center, notification, completionHandler);
            return;
        }
        ((FirebaseCloudMessagingImplementation)CrossFirebaseCloudMessaging.Current)
            .WillPresentNotification(center, notification, completionHandler);
    }
}
#endif
