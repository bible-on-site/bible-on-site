namespace BibleOnSite.Helpers;

public static class SearchGridLayout
{
    public static int SearchGridSpan(double width) => width >= 680 ? 2 : 1;
}
