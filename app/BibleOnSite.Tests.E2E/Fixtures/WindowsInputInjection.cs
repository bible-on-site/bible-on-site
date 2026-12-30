using System.Drawing;
using System.Runtime.InteropServices;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;
using Windows.UI.Input.Preview.Injection;
using InjectedInputVisualizationMode = Windows.UI.Input.Preview.Injection.InjectedInputVisualizationMode;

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
    private static readonly TimeSpan FrameInterval = TimeSpan.FromMilliseconds(16);
    private const InjectedInputPointerOptions ContactOptions = InjectedInputPointerOptions.InContact
        | InjectedInputPointerOptions.InRange
        | InjectedInputPointerOptions.Primary;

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

    public static void Click(Point point, MouseButton button = MouseButton.Left, bool doubleClick = false)
    {
        var (x, y) = Normalize(point);
        var (down, up) = button switch
        {
            MouseButton.Left => (InjectedInputMouseOptions.LeftDown, InjectedInputMouseOptions.LeftUp),
            MouseButton.Right => (InjectedInputMouseOptions.RightDown, InjectedInputMouseOptions.RightUp),
            MouseButton.Middle => (InjectedInputMouseOptions.MiddleDown, InjectedInputMouseOptions.MiddleUp),
            _ => throw new NotSupportedException($"Windows input injection does not map mouse button {button}."),
        };
        var events = new List<InjectedInputMouseInfo>
        {
            // Keep the move and buttons in one ordered batch so the press
            // hit-tests at the target rather than at the cursor's prior position.
            new()
            {
                MouseOptions = InjectedInputMouseOptions.Move
                    | InjectedInputMouseOptions.Absolute
                    | InjectedInputMouseOptions.VirtualDesk,
                DeltaX = x,
                DeltaY = y,
            },
            new() { MouseOptions = down },
            new() { MouseOptions = up },
        };
        if (doubleClick)
        {
            events.Add(new InjectedInputMouseInfo { MouseOptions = down });
            events.Add(new InjectedInputMouseInfo { MouseOptions = up });
        }
        RequiredInjector().InjectMouseInput(events);
    }

    /// <summary>
    /// Taps once with an injected finger at physical screen pixels. A tap is
    /// a down/up pair rather than a zero-length swipe: stationary swipe frames
    /// model a held contact, not a tap.
    /// </summary>
    public static async Task TapTouchAsync(Point point)
    {
        var injector = RequiredInjector();
        injector.InitializeTouchInjection(InjectedInputVisualizationMode.Default);
        try
        {
            injector.InjectTouchInput([TouchAt(point,
                ContactOptions | InjectedInputPointerOptions.PointerDown | InjectedInputPointerOptions.New)]);
            injector.InjectTouchInput([TouchAt(point, InjectedInputPointerOptions.PointerUp)]);
            // Injection is queued asynchronously; keep the virtual contact
            // device alive until the release frame reaches the input queue.
            await Task.Delay(FrameInterval);
        }
        finally
        {
            injector.UninitializeTouchInjection();
        }
    }

    /// <summary>
    /// Taps once with an injected pen tip at physical screen pixels, using the
    /// same immediate down/up contact shape as a touch tap.
    /// </summary>
    public static async Task TapPenAsync(Point point)
    {
        var injector = RequiredInjector();
        injector.InitializePenInjection(InjectedInputVisualizationMode.Default);
        try
        {
            injector.InjectPenInput(PenAt(point,
                ContactOptions | InjectedInputPointerOptions.PointerDown | InjectedInputPointerOptions.New));
            injector.InjectPenInput(PenAt(point, InjectedInputPointerOptions.PointerUp));
            // Injection is queued asynchronously; keep the virtual pen device
            // alive until the release frame reaches the input queue.
            await Task.Delay(FrameInterval);
        }
        finally
        {
            injector.UninitializePenInjection();
        }
    }

    /// <summary>Drags one injected finger across the screen in physical screen pixels.</summary>
    public static Task DragTouchAsync(Point start, Point end) => TouchSwipeAsync(start, end);

    /// <summary>Drags one injected pen tip across the screen in physical screen pixels.</summary>
    public static Task DragPenAsync(Point start, Point end) => PenSwipeAsync(start, end);

    /// <summary>One touch contact dragged between two physical screen points.</summary>
    public static async Task TouchSwipeAsync(Point from, Point to)
    {
        var injector = RequiredInjector();
        injector.InitializeTouchInjection(InjectedInputVisualizationMode.Default);
        try
        {
            foreach (var (point, options) in SwipeFrames(from, to))
            {
                injector.InjectTouchInput([TouchAt(point, options)]);
                await Task.Delay(FrameInterval);
            }
        }
        finally
        {
            injector.UninitializeTouchInjection();
        }
    }

    /// <summary>A pen stroke between two physical screen points.</summary>
    public static async Task PenSwipeAsync(Point from, Point to)
    {
        var injector = RequiredInjector();
        injector.InitializePenInjection(InjectedInputVisualizationMode.Default);
        try
        {
            foreach (var (point, options) in SwipeFrames(from, to))
            {
                injector.InjectPenInput(PenAt(point, options));
                await Task.Delay(FrameInterval);
            }
        }
        finally
        {
            injector.UninitializePenInjection();
        }
    }

    /// <summary>A left-button drag between two physical screen points.</summary>
    public static async Task MouseDragAsync(Point from, Point to)
    {
        var injector = RequiredInjector();
        InjectedInputMouseInfo MoveTo(Point point)
        {
            var (x, y) = Normalize(point);
            return new InjectedInputMouseInfo
            {
                MouseOptions = InjectedInputMouseOptions.Move
                    | InjectedInputMouseOptions.Absolute
                    | InjectedInputMouseOptions.VirtualDesk,
                DeltaX = x,
                DeltaY = y,
            };
        }

        injector.InjectMouseInput([MoveTo(from), new InjectedInputMouseInfo { MouseOptions = InjectedInputMouseOptions.LeftDown }]);
        foreach (var (point, _) in SwipeFrames(from, to))
        {
            injector.InjectMouseInput([MoveTo(point)]);
            await Task.Delay(FrameInterval);
        }
        injector.InjectMouseInput([new InjectedInputMouseInfo { MouseOptions = InjectedInputMouseOptions.LeftUp }]);
    }

    private static IEnumerable<(Point Point, InjectedInputPointerOptions Options)> SwipeFrames(Point from, Point to)
    {
        const int Steps = 12;

        yield return (from, ContactOptions | InjectedInputPointerOptions.PointerDown | InjectedInputPointerOptions.New);
        for (var step = 1; step <= Steps; step++)
        {
            var point = new Point(
                from.X + ((to.X - from.X) * step / Steps),
                from.Y + ((to.Y - from.Y) * step / Steps));
            yield return (point, ContactOptions | InjectedInputPointerOptions.Update);
        }
        yield return (to, InjectedInputPointerOptions.PointerUp);
    }

    private static InjectedInputTouchInfo TouchAt(Point point, InjectedInputPointerOptions options) => new()
    {
        PointerInfo = PointerAt(point, options),
        Contact = new InjectedInputRectangle { Left = -2, Top = -2, Right = 2, Bottom = 2 },
        Pressure = 1,
        TouchParameters = InjectedInputTouchParameters.Contact | InjectedInputTouchParameters.Pressure,
    };

    private static InjectedInputPenInfo PenAt(Point point, InjectedInputPointerOptions options) => new()
    {
        PointerInfo = PointerAt(point, options),
        Pressure = 0.5,
        PenParameters = InjectedInputPenParameters.Pressure,
    };

    private static InjectedInputPointerInfo PointerAt(Point point, InjectedInputPointerOptions options) => new()
    {
        PointerId = 1,
        PointerOptions = options,
        PixelLocation = new InjectedInputPoint { PositionX = point.X, PositionY = point.Y },
    };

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
