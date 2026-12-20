using BibleOnSite.Controls;
using BibleOnSite.DeviceTests.Runner;
using BibleOnSite.Handlers;
using BibleOnSite.Helpers;
using Microsoft.Extensions.DependencyInjection;

namespace BibleOnSite.DeviceTests;

public static class MauiProgram
{
    public static MauiApp CreateMauiApp()
    {
        var builder = MauiApp.CreateBuilder();
        builder.UseMauiApp<Microsoft.Maui.Controls.Application>()
            .ConfigureFonts(fonts => fonts.AddFont("AlHeperekUI-Regular.ttf", ScriptureFonts.Family))
            .ConfigureMauiHandlers(handlers => handlers.AddHandler<PasukTextLabel, PasukTextLabelHandler>());
        builder.Services.AddSingleton(new TestOptions
        {
            Assemblies = { typeof(MauiProgram).Assembly },
        });
        builder.Services.AddSingleton(new HeadlessRunnerOptions());
        builder.Services.AddTransient<HeadlessTestRunner>();
        return builder.Build();
    }
}
