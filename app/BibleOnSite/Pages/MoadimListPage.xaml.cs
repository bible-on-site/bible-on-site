#if WINDOWS
using BibleOnSite.Helpers;
#endif
using BibleOnSite.ViewModels;

namespace BibleOnSite.Pages;

/// <summary>מועדים על הפרק section landing — the catalogue grouped by Hebrew month.</summary>
// Codacy: S2333 false positive — partial is required by the XAML code generator.
#pragma warning disable S2333
public partial class MoadimListPage : ContentPage //NOSONAR
#pragma warning restore S2333
{
    private readonly MoadimListViewModel _viewModel;

    public MoadimListPage() : this(new MoadimListViewModel()) { }

    public MoadimListPage(MoadimListViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        BindingContext = _viewModel;
#if WINDOWS
        MoadimCollectionView.MaximumWidthRequest = MoadimCatalogueLayout.MaxWidth;
        MoadimCollectionView.ItemsLayout = new GridItemsLayout(1, ItemsLayoutOrientation.Vertical)
        {
            HorizontalItemSpacing = 8,
        };
        SizeChanged += (_, _) => UpdateCatalogueSpan();
#endif
    }

    protected override void OnAppearing()
    {
        base.OnAppearing();
        _ = _viewModel.LoadAsync();
    }

#if WINDOWS
    private void UpdateCatalogueSpan()
    {
        var layout = (GridItemsLayout)MoadimCollectionView.ItemsLayout;
        var span = MoadimCatalogueLayout.ColumnCount(Width);
        if (layout.Span != span)
        {
            layout.Span = span;
        }
    }
#endif
}
