using System.ComponentModel;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Pages;

/// <summary>סימניות management inside העדפות: open, rename or remove saved perakim.</summary>
#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration.
public partial class BookmarksPage : PreferencesPageBase, IWindowsDesktopSurface
#pragma warning restore S2333
{
    private Grid? _activeEditor;

    public BookmarksPage()
    {
        InitializeComponent();
        BindingContext = new BookmarksPreferencesViewModel();
    }

    public BookmarksPage(BookmarksPreferencesViewModel viewModel)
    {
        InitializeComponent();
        BindingContext = viewModel;
    }

    protected override void OnAppearing()
    {
        base.OnAppearing();
        if (BindingContext is BookmarksPreferencesViewModel viewModel)
        {
            viewModel.RefreshBookmarks();
        }
    }

    bool IWindowsDesktopSurface.DismissTopmostSurface()
    {
        if (BindingContext is not BookmarksPreferencesViewModel viewModel ||
            viewModel.Bookmarks.FirstOrDefault(row => row.IsRenaming) is not { } row)
        {
            return false;
        }

        viewModel.CancelRenameCommand.Execute(row);
        return true;
    }

    bool IWindowsDesktopSurface.FocusInitialElement()
    {
        if (BindingContext is not BookmarksPreferencesViewModel viewModel ||
            viewModel.Bookmarks.FirstOrDefault(row => row.IsRenaming) is not { } row)
        {
            return false;
        }

        Dispatcher.Dispatch(() => this.GetVisualTreeDescendants().OfType<Entry>()
            .FirstOrDefault(entry => ReferenceEquals(entry.BindingContext, row) && row.IsRenaming)?.Focus());
        return true;
    }

    private void OnRenameEditorCompleted(object? sender, EventArgs e)
    {
        if (sender is Entry { BindingContext: BookmarkRowViewModel { IsRenaming: true } row } &&
            BindingContext is BookmarksPreferencesViewModel viewModel)
        {
            viewModel.SaveRenameCommand.Execute(row);
        }
    }

    private void OnRenameEditorHandlerChanging(object? sender, HandlerChangingEventArgs e)
    {
#if WINDOWS
        if (e.OldHandler?.PlatformView is Microsoft.UI.Xaml.Controls.TextBox textBox)
        {
            textBox.PreviewKeyDown -= OnRenameKeyDown;
        }
#endif
    }

    private void OnRenameEditorHandlerChanged(object? sender, EventArgs e)
    {
#if WINDOWS
        if (sender is Entry { Handler.PlatformView: Microsoft.UI.Xaml.Controls.TextBox textBox })
        {
            textBox.PreviewKeyDown += OnRenameKeyDown;
        }
#endif
    }

#if WINDOWS
    private void OnRenameKeyDown(object sender, Microsoft.UI.Xaml.Input.KeyRoutedEventArgs e)
    {
        if (BindingContext is not BookmarksPreferencesViewModel viewModel ||
            _activeEditor?.BindingContext is not BookmarkRowViewModel { IsRenaming: true } row)
        {
            return;
        }

        if (e.Key == Windows.System.VirtualKey.Enter)
        {
            e.Handled = true;
            viewModel.SaveRenameCommand.Execute(row);
        }
        else if (e.Key == Windows.System.VirtualKey.Escape)
        {
            e.Handled = true;
            viewModel.CancelRenameCommand.Execute(row);
        }
    }
#endif

    private void OnRenameEditorPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (DeviceInfo.Platform != DevicePlatform.WinUI || e.PropertyName != nameof(IsVisible) ||
            sender is not Grid editor || editor.BindingContext is not BookmarkRowViewModel row)
        {
            return;
        }

        var isRenaming = editor.IsVisible;
        if (isRenaming)
        {
            _activeEditor = editor;
        }
        else if (ReferenceEquals(_activeEditor, editor))
        {
            _activeEditor = null;
        }
        else
        {
            return;
        }

        Dispatcher.Dispatch(() =>
        {
            if (!ReferenceEquals(editor.BindingContext, row) || row.IsRenaming != isRenaming)
            {
                return;
            }

            if (isRenaming)
            {
                editor.Children.OfType<Entry>().FirstOrDefault()?.Focus();
            }
            else if (BindingContext is BookmarksPreferencesViewModel viewModel &&
                !viewModel.Bookmarks.Any(item => item.IsRenaming) && editor.Parent is Grid container)
            {
                container.GetVisualTreeDescendants().OfType<Button>()
                    .FirstOrDefault(button => button.AutomationId == row.RenameAutomationId)?.Focus();
            }
        });
    }
}
