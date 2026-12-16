using BibleOnSite.Services;
using CommunityToolkit.Mvvm.ComponentModel;

namespace BibleOnSite.ViewModels;

/// <summary>
/// Volume controls for recitation and recorded lessons.
/// The recitation slider edits the same <see cref="PreferencesService.RecitationVolume"/>
/// the recitation settings link to.
/// </summary>
public class SoundPreferencesViewModel : ObservableObject
{
    private readonly PreferencesService _preferencesService;

    public SoundPreferencesViewModel() : this(PreferencesService.Instance)
    {
    }

    public SoundPreferencesViewModel(PreferencesService preferencesService)
    {
        _preferencesService = preferencesService;
        BibleOnSite.Helpers.WeakPreferencesSubscription.Subscribe(this, _preferencesService, static model => model.OnPreferencesChanged(null, EventArgs.Empty));
    }

    /// <summary>קריינות playback volume (0–1).</summary>
    public double RecitationVolume
    {
        get => _preferencesService.RecitationVolume;
        set { _preferencesService.RecitationVolume = value; OnPropertyChanged(); }
    }

    /// <summary>Recorded lessons playback volume (0–1).</summary>
    public double LessonsVolume
    {
        get => _preferencesService.LessonsVolume;
        set { _preferencesService.LessonsVolume = value; OnPropertyChanged(); }
    }

    private void OnPreferencesChanged(object? sender, EventArgs e)
    {
        OnPropertyChanged(nameof(RecitationVolume));
        OnPropertyChanged(nameof(LessonsVolume));
    }
}
