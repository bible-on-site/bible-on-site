namespace BibleOnSite.Helpers;

/// <summary>Allows one recitation error dialog across all reader pages.</summary>
internal static class RecitationErrorDialog
{
    private static int _showing;

    public static async Task ShowAsync(Func<Task> presentAsync)
    {
        if (Interlocked.CompareExchange(ref _showing, 1, 0) != 0)
        {
            return;
        }

        try
        {
            await presentAsync();
        }
        finally
        {
            Volatile.Write(ref _showing, 0);
        }
    }
}
