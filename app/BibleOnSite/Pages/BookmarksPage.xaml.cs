using BibleOnSite.Controls;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Pages;

/// <summary>סימניות management inside העדפות: open, rename or remove saved perakim.</summary>
#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration.
public partial class BookmarksPage : PreferencesPageBase
#pragma warning restore S2333
{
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
}
