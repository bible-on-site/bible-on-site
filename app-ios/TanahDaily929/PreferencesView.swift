import SwiftUI
import TanahFeatureState
import UIKit

struct PreferencesView: View {
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.openURL) private var openURL
    private let taamimModes = ["משולב", "תחתון", "עליון"]
    private let allCustomsLabel = "כל המנהגים"
    private let haftaraCustomLabels = ["sefaradi": "ספרדים", "ashkenazi": "אשכנזים", "temani": "תימנים"]

    var body: some View {
        Form {
            Section("קריאה") {
                Button {
                    viewModel.activate(route: .bookmarks)
                } label: {
                    Label("סימניות", systemImage: "bookmark")
                }
                .accessibilityIdentifier("PreferencesBookmarks")
                Picker("פרק לפתיחה", selection: preference(\.perekToLoad)) {
                    Text("הפרק היומי").tag(PerekToLoadPreference.todays)
                    Text("הפרק האחרון שנלמד").tag(PerekToLoadPreference.lastLearnt)
                }
                Toggle("מסורה על הפרק", isOn: preference(\.masoraMenuEnabled))
                    .accessibilityIdentifier("MasoraMenuEnabled")
                Picker("טעמים", selection: preference(\.taamimMode)) {
                    ForEach(taamimModes.indices, id: \.self) { mode in
                        Text(taamimModes[mode]).tag(mode)
                    }
                }
                .accessibilityValue(taamimModes[viewModel.preferencesSnapshot.taamimMode])
                .accessibilityIdentifier("TaamimModePicker")
                Toggle("מיסוך שמות קודש", isOn: preference(\.divineNameMaskingEnabled))
                    .accessibilityIdentifier("DivineNameMaskingEnabled")
            }
            Section("מנהגי קריאה") {
                Picker("מנהג חלוקת העליות", selection: preference(\.aliyahCustom)) {
                    Text(allCustomsLabel).tag(ReadingAliyahSelection.allCustoms)
                    ForEach(ReadingAliyahSelection.namedCustoms, id: \.self) { custom in
                        Text(custom).tag(custom)
                    }
                }
                .accessibilityValue(aliyahCustomLabel)
                .accessibilityIdentifier("AliyahMinhagPicker")
                Picker("מנהג קריאת ההפטרה", selection: preference(\.haftaraCustom)) {
                    Text(allCustomsLabel).tag(ReadingHaftaraSelection.allCustoms)
                    ForEach(["sefaradi", "ashkenazi", "temani"], id: \.self) { custom in
                        Text(haftaraCustomLabels[custom] ?? allCustomsLabel).tag(custom)
                    }
                }
                .accessibilityValue(haftaraCustomLabels[viewModel.preferencesSnapshot.haftaraCustom] ?? allCustomsLabel)
                .accessibilityIdentifier("HaftaraMinhagPicker")
            }
            Section("תצוגה") {
                slider("גודל גופן", \.fontFactor, in: 0.5...2, step: 0.05, multiplier: 100, suffix: "%")
                slider("גודל גופן פסוקים", \.pasukFontPercent, in: 50...200, step: 1, suffix: "%")
                slider("גודל גופן מאמרים", \.articleFontPercent, in: 50...200, step: 1, suffix: "%")
                slider("ריווח אותיות", \.readingLetterSpacing, in: 0...2, step: 0.05)
            }
            Section("קריינות") {
                Toggle("הפעלת קריינות", isOn: preference(\.qriynotEnabled))
                    .accessibilityIdentifier("QriynotEnabled")
                slider("מהירות קריינות", \.recitationSpeed, in: 0.5...2, step: 0.05, identifier: "RecitationSpeed")
                Toggle("גלילה אוטומטית", isOn: preference(\.recitationAutoScroll))
                    .accessibilityIdentifier("RecitationAutoScroll")
                slider(
                    "עוצמת קריינות", \.recitationVolume, in: 0...1, step: 0.05,
                    multiplier: 100, suffix: "%", identifier: "RecitationVolume"
                )
                versePauseControl
            }
            if viewModel.dailyRemindersSupported {
                Section("התראות") {
                    Toggle(isOn: dailyReminderBinding) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("התראה על הפרק היומי")
                            Text("בכל יום לימוד, בבוקר")
                                .font(AppTypography.font(.caption))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .disabled(viewModel.dailyReminderChangeInFlight)
                    .accessibilityIdentifier("DailyPerekPushSwitch")
                }
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityIdentifier("PreferencesForm")
        .alert(
            "התראות חסומות",
            isPresented: reminderAlertBinding(.permissionDenied),
            actions: {
                Button("פתח הגדרות") {
                    openNotificationSettings()
                }
                Button("ביטול", role: .cancel) {}
            },
            message: {
                Text("כדי לקבל התראה על הפרק היומי צריך לאפשר התראות בהגדרות המכשיר")
            }
        )
        .alert(
            "שגיאה",
            isPresented: reminderAlertBinding(.failed),
            actions: {
                Button("סגור", role: .cancel) {}
            },
            message: {
                Text("הפעלת ההתראות נכשלה. נסו שוב מאוחר יותר")
            }
        )
    }

    private var dailyReminderBinding: Binding<Bool> {
        Binding(
            get: { viewModel.preferencesSnapshot.dailyPerekReminderEnabled },
            set: { viewModel.setDailyPerekReminderEnabled($0) }
        )
    }

    private func reminderAlertBinding(_ alert: DailyReminderAlert) -> Binding<Bool> {
        Binding(
            get: { viewModel.dailyReminderAlert == alert },
            set: { presented in
                if !presented && viewModel.dailyReminderAlert == alert {
                    viewModel.dailyReminderAlert = nil
                }
            }
        )
    }

    private func openNotificationSettings() {
        let settingsURLString: String
        if #available(iOS 16.0, *) {
            settingsURLString = UIApplication.openNotificationSettingsURLString
        } else {
            settingsURLString = UIApplication.openSettingsURLString
        }
        if let url = URL(string: settingsURLString) {
            openURL(url)
        }
    }

    private var versePauseControl: some View {
        let pause = preference(\.recitationVersePauseMs)
        let useOriginal = Binding(
            get: { pause.wrappedValue < 0 },
            set: { pause.wrappedValue = $0 ? -1 : 0 }
        )
        return VStack(alignment: .leading) {
            Toggle("הפסקות לפי ההקלטה", isOn: useOriginal)
                .accessibilityIdentifier("RecitationOriginalVersePause")
            if !useOriginal.wrappedValue {
                let seconds = (Double(pause.wrappedValue) / 1000).formatted(.number.precision(.fractionLength(0...3)))
                Stepper(value: pause, in: 0...5000, step: 100) {
                    Text("הפסקה בין פסוקים: \(seconds) שניות")
                }
                .accessibilityIdentifier("RecitationVersePauseMs")
            }
        }
    }

    private var aliyahCustomLabel: String {
        let custom = viewModel.preferencesSnapshot.aliyahCustom
        return custom == ReadingAliyahSelection.allCustoms ? allCustomsLabel : custom
    }

    private func preference<Value>(_ key: WritableKeyPath<ShellPreferenceSnapshot, Value>) -> Binding<Value> {
        Binding(
            get: { viewModel.preferencesSnapshot[keyPath: key] },
            set: { value in viewModel.updatePreferences { $0[keyPath: key] = value } }
        )
    }

    private func slider(
        _ label: String,
        _ key: WritableKeyPath<ShellPreferenceSnapshot, Double>,
        in range: ClosedRange<Double>,
        step: Double,
        multiplier: Double = 1,
        suffix: String = "",
        identifier: String? = nil
    ) -> some View {
        let value = preference(key)
        let display = (value.wrappedValue * multiplier).formatted(.number.precision(.fractionLength(0...2))) + suffix
        return VStack(alignment: .leading) {
            Text("\(label): \(display)")
            if let identifier {
                Slider(value: value, in: range, step: step) { Text(label) }
                    .accessibilityValue(display)
                    .accessibilityIdentifier(identifier)
            } else {
                Slider(value: value, in: range, step: step) { Text(label) }
                    .accessibilityValue(display)
            }
        }
    }
}
