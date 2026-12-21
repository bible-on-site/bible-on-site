using BibleOnSite.Controls;

namespace BibleOnSite;

/// <summary>Tracks the visible nested illustration carousel whose gestures must win over the outer perek carousel.</summary>
internal static class PerekIllustrationGallerySwipe
{
    private static readonly List<Registration> Registrations = [];

    public static void Register(CarouselView carousel, PerekIllustrationGallery owner)
    {
        Registrations.RemoveAll(registration =>
            !registration.Carousel.TryGetTarget(out _) || !registration.Owner.TryGetTarget(out _));
        if (Registrations.Any(registration =>
                registration.Carousel.TryGetTarget(out var existing) && ReferenceEquals(existing, carousel)))
        {
            return;
        }
        Registrations.Add(new Registration(new WeakReference<CarouselView>(carousel), new WeakReference<PerekIllustrationGallery>(owner)));
    }

    public static PerekIllustrationGallery? HitTest(float x, float y)
    {
        for (var index = Registrations.Count - 1; index >= 0; index--)
        {
            var registration = Registrations[index];
            if (!registration.Carousel.TryGetTarget(out var carousel) ||
                !registration.Owner.TryGetTarget(out var owner) ||
                carousel.Handler?.PlatformView is not Android.Views.View view)
            {
                Registrations.RemoveAt(index);
                continue;
            }
            if (!owner.AllowsGallerySwipe)
            {
                continue;
            }

            var visibleBounds = new Android.Graphics.Rect();
            if (!view.IsShown || !view.GetGlobalVisibleRect(visibleBounds) || view.RootView == null)
            {
                continue;
            }

            // Raw touch positions are screen coordinates; the visible rect starts in the root view's coordinate space.
            var rootLocation = new int[2];
            view.RootView.GetLocationOnScreen(rootLocation);
            visibleBounds.Offset(rootLocation[0], rootLocation[1]);
            if (x >= visibleBounds.Left && x < visibleBounds.Right &&
                y >= visibleBounds.Top && y < visibleBounds.Bottom)
            {
                return owner;
            }
        }
        return null;
    }

    private sealed record Registration(
        WeakReference<CarouselView> Carousel,
        WeakReference<PerekIllustrationGallery> Owner);
}
