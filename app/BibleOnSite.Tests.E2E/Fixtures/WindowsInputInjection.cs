using System.Drawing;
using System.Runtime.InteropServices;
using FlaUI.Core.WindowsAPI;
using Windows.UI.Input.Preview.Injection;

namespace BibleOnSite.Tests.E2E.Fixtures;

/// <summary>
/// Windows' modern input-injection channel. FlaUI's SendInput backend is
/// inert in some automation sessions; InputInjector reaches the same system
/// input queue when the brokered injection service is available.
/// </summary>
internal static class WindowsInputInjection
{
    private const int VirtualScreenX = 76;
    private const int VirtualScreenY = 77;
    private const int VirtualScreenWidth = 78;
    private const int VirtualScreenHeight = 79;

    private static readonly InputInjector? Injector = InputInjector.TryCreate();

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index); //NOSONAR — normalized injection coordinates require the virtual-screen metrics.

    public static void PressKey(VirtualKeyShort virtualKey) => PressChord([], virtualKey);

    /// <summary>Presses the modifiers in order, taps the key, then releases in reverse.</summary>
    public static void PressChord(VirtualKeyShort[] modifiers, VirtualKeyShort key)
    {
        var events = new List<InjectedInputKeyboardInfo>();
        foreach (var modifier in modifiers)
        {
            events.Add(new InjectedInputKeyboardInfo { VirtualKey = (ushort)modifier });
        }
        events.Add(new InjectedInputKeyboardInfo { VirtualKey = (ushort)key });
        events.Add(new InjectedInputKeyboardInfo { VirtualKey = (ushort)key, KeyOptions = InjectedInputKeyOptions.KeyUp });
        for (var i = modifiers.Length - 1; i >= 0; i--)
        {
            events.Add(new InjectedInputKeyboardInfo { VirtualKey = (ushort)modifiers[i], KeyOptions = InjectedInputKeyOptions.KeyUp });
        }
        RequiredInjector().InjectKeyboardInput(events);
    }

    public static void Click(Point point)
    {
        var (x, y) = Normalize(point);
        // Keep the move and buttons in one ordered batch so the press
        // hit-tests at the target rather than at the cursor's prior position.
        RequiredInjector().InjectMouseInput([
            new InjectedInputMouseInfo
            {
                MouseOptions = InjectedInputMouseOptions.Move
                    | InjectedInputMouseOptions.Absolute
                    | InjectedInputMouseOptions.VirtualDesk,
                DeltaX = x,
                DeltaY = y,
            },
            new InjectedInputMouseInfo { MouseOptions = InjectedInputMouseOptions.LeftDown },
            new InjectedInputMouseInfo { MouseOptions = InjectedInputMouseOptions.LeftUp },
        ]);
    }

    private static InputInjector RequiredInjector() => Injector
        ?? throw new InvalidOperationException("Windows input injection is unavailable in this session.");

    private static (int X, int Y) Normalize(Point point)
    {
        var left = GetSystemMetrics(VirtualScreenX);
        var top = GetSystemMetrics(VirtualScreenY);
        var width = Math.Max(1, GetSystemMetrics(VirtualScreenWidth) - 1);
        var height = Math.Max(1, GetSystemMetrics(VirtualScreenHeight) - 1);
        return ((point.X - left) * 65535 / width, (point.Y - top) * 65535 / height);
    }
}
