using Android.App;
using Android.Views;
using Microsoft.Maui;
using System.Runtime.CompilerServices;
using AndroidWindow = Android.Views.Window;

namespace BibleOnSite.Controls;

#pragma warning disable S2333 // Shared with the XAML-generated control and its code-behind.
public partial class PerushimSheet
#pragma warning restore S2333
{
    private ContentPage? _keyboardPage;
    private AndroidWindow? _keyboardWindow;
    private Layout? _keyboardLayout;
    private SoftInput _previousSoftInputMode;
    private SafeAreaEdges _previousSafeAreaEdges;

    protected override void OnPropertyChanged([CallerMemberName] string? propertyName = null)
    {
        base.OnPropertyChanged(propertyName);
        if (propertyName == nameof(IsVisible))
        {
            TrackKeyboardPage();
        }
    }

    protected override void OnHandlerChanged()
    {
        base.OnHandlerChanged();
        TrackKeyboardPage();
    }

    private void TrackKeyboardPage()
    {
        if (!IsVisible || Handler is null)
        {
            if (_keyboardPage is { } page)
            {
                page.Appearing -= OnKeyboardPageAppearing;
                page.Disappearing -= OnKeyboardPageDisappearing;
                _keyboardPage = null;
                ReleaseKeyboardAvoidance();
            }

            return;
        }

        if (_keyboardPage is not null)
        {
            return;
        }

        for (var ancestor = Parent; ancestor is not null; ancestor = ancestor.Parent)
        {
            if (ancestor is ContentPage page)
            {
                _keyboardPage = page;
                page.Appearing += OnKeyboardPageAppearing;
                page.Disappearing += OnKeyboardPageDisappearing;
                ApplyKeyboardAvoidance();
                return;
            }
        }
    }

    private void OnKeyboardPageAppearing(object? sender, EventArgs e) => ApplyKeyboardAvoidance();

    private void OnKeyboardPageDisappearing(object? sender, EventArgs e) => ReleaseKeyboardAvoidance();

    private void ApplyKeyboardAvoidance()
    {
        if (_keyboardWindow is not null
            || _keyboardPage?.Content is not Layout layout
            || _keyboardPage.Window?.Handler?.PlatformView is not Activity { Window: { Attributes: { } attributes } window })
        {
            return;
        }

        _keyboardWindow = window;
        _keyboardLayout = layout;
        _previousSoftInputMode = attributes.SoftInputMode;
        _previousSafeAreaEdges = layout.SafeAreaEdges;
        // Resize keeps the reader at the same top coordinate. The reader's bottom edge
        // also needs the IME inset when Android lays out edge to edge.
        layout.SafeAreaEdges = new SafeAreaEdges(_previousSafeAreaEdges.Left, _previousSafeAreaEdges.Top,
            _previousSafeAreaEdges.Right, SafeAreaRegions.All);
        window.SetSoftInputMode((_previousSoftInputMode & ~SoftInput.MaskAdjust) | SoftInput.AdjustResize);
    }

    private void ReleaseKeyboardAvoidance()
    {
        if (_keyboardWindow is not { } window || _keyboardLayout is not { } layout)
        {
            return;
        }

        SearchBar.Unfocus();
        layout.SafeAreaEdges = _previousSafeAreaEdges;
        window.SetSoftInputMode(_previousSoftInputMode);
        _keyboardWindow = null;
        _keyboardLayout = null;
    }
}
