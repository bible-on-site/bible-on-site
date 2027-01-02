import SwiftUI
import TanahFeatureState

struct LearningCalendarView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var calendar: LearningCalendarViewModel?
    @State private var loadFailed = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        GeometryReader { geometry in
            ScrollView {
                if let calendar {
                    let width = min(geometry.size.width - 24, 820)
                    VStack(spacing: 12) {
                        controls(calendar)
                        calendarContent(calendar, width: width)
                    }
                    .frame(width: width)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity)
                } else if loadFailed {
                    VStack(spacing: 12) {
                        Text("לא ניתן לטעון את לוח הלימוד")
                        Button("ניסיון נוסף") { Task { await load() } }
                    }
                    .frame(maxWidth: .infinity)
                    .padding()
                } else {
                    ProgressView("טוען את לוח הלימוד")
                        .frame(maxWidth: .infinity)
                        .padding()
                }
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .task { if calendar == nil { await load() } }
        .task(id: scenePhase) {
            if scenePhase == .active { await refreshAcrossNightfall() }
        }
    }

    private func controls(_ state: LearningCalendarViewModel) -> some View {
        VStack(spacing: 8) {
            HStack(spacing: 4) {
                ForEach(LearningCalendarMode.allCases, id: \.self) { mode in
                    Button {
                        calendar?.setMode(mode)
                    } label: {
                        Text(mode.rawValue)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(
                                state.mode == mode ? HomeColors.blue : HomeColors.cardSurface,
                                in: RoundedRectangle(cornerRadius: 8)
                            )
                            .foregroundStyle(state.mode == mode ? Color.white : HomeColors.primaryText)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(state.mode == mode ? .isSelected : [])
                    .accessibilityIdentifier(mode.accessibilityID)
                }
            }
            HStack {
                arrow(state, direction: -1)
                Spacer(minLength: 0)
                Text(state.heading)
                    .font(AppTypography.font(.headline))
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("CalendarPeriod")
                Spacer(minLength: 0)
                arrow(state, direction: 1)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack { ForEach(pickers(state), id: \.identifier) { $0 } }
            }
            HStack {
                Button("היום") {
                    try? calendar?.goToToday(viewModel.services.hebrewClock.todayDateNumber())
                }
                .frame(minHeight: 44)
                .accessibilityIdentifier("CalendarToday")
                CalendarPDFExportButton(request: state.pdfRequest)
            }
        }
        .foregroundStyle(HomeColors.primaryText)
    }

    private func pickers(_ state: LearningCalendarViewModel) -> [CalendarPicker] {
        var pickers: [CalendarPicker] = []
        if state.mode == .month {
            pickers.append(
                CalendarPicker(title: "חודש", value: state.month.title, identifier: "CalendarMonthPicker") {
                    ForEach(state.yearMonths, id: \.self) { month in
                        Button(month.title) { calendar?.selectMonth(month) }
                    }
                }
            )
        }
        if state.mode != .cycle {
            pickers.append(
                CalendarPicker(
                    title: "שנה", value: LearningCalendarMonth.yearTitle(state.month.year),
                    identifier: "CalendarYearPicker"
                ) {
                    ForEach(state.years, id: \.self) { year in
                        Button(LearningCalendarMonth.yearTitle(year)) { calendar?.selectYear(year) }
                    }
                }
            )
        }
        pickers.append(
            CalendarPicker(title: "מחזור", value: "\(state.cycleNumber)", identifier: "CalendarCyclePicker") {
                ForEach(state.cycles, id: \.number) { cycle in
                    Button(cycle.calendarTitle) { calendar?.selectCycle(cycle.number) }
                }
            }
        )
        return pickers
    }

    private func arrow(_ state: LearningCalendarViewModel, direction: Int) -> some View {
        Button {
            calendar?.move(direction)
        } label: {
            Image(systemName: direction < 0 ? "chevron.backward" : "chevron.forward")
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .disabled(!state.canMove(direction))
        .accessibilityLabel(state.movementLabel(direction))
        .accessibilityIdentifier(direction < 0 ? "CalendarPrevMonth" : "CalendarNextMonth")
    }

    @ViewBuilder
    private func calendarContent(_ state: LearningCalendarViewModel, width: CGFloat) -> some View {
        switch state.mode {
        case .month:
            grid(state, month: state.month, width: width)
        case .year:
            miniMonths(state, months: state.yearMonths, width: width, identifier: "CalendarYearMonth")
        case .cycle:
            let start = HebrewDateCalendar.formattedDate(state.cycle.startDate)
            let end = HebrewDateCalendar.formattedDate(state.cycle.endDate)
            Text("\(start) - \(end)")
                .font(AppTypography.font(.subheadline))
                .multilineTextAlignment(.center)
            miniMonths(state, months: state.cycleMonths, width: width, identifier: "CalendarCycleMonth")
        }
    }

    private func miniMonths(
        _ state: LearningCalendarViewModel, months: [LearningCalendarMonth], width: CGFloat, identifier: String
    ) -> some View {
        let columns = width >= 560 ? 2 : 1
        let monthWidth = (width - CGFloat(columns - 1) * 12) / CGFloat(columns)
        return LazyVGrid(columns: Array(repeating: GridItem(.fixed(monthWidth), spacing: 12), count: columns)) {
            ForEach(months, id: \.self) { month in
                Button {
                    calendar?.selectMonth(month, showMonth: true)
                } label: {
                    VStack(spacing: 6) {
                        Text(state.mode == .cycle ? month.fullTitle : month.title).font(AppTypography.font(.headline))
                        grid(
                            state, month: month, width: monthWidth, compact: true,
                            inCycle: state.mode == .cycle ? state.cycleNumber : nil
                        )
                        .accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(month.fullTitle)
                .accessibilityHint("מעבר לתצוגה חודשית")
                .accessibilityIdentifier(identifier)
            }
        }
    }

    private func grid(
        _ state: LearningCalendarViewModel, month: LearningCalendarMonth, width: CGFloat, compact: Bool = false,
        inCycle cycleNumber: Int? = nil
    ) -> some View {
        let cellWidth = (width - 12) / 7
        let weeks = state.weeks(for: month, inCycle: cycleNumber)
        return VStack(spacing: 2) {
            HStack(spacing: 2) {
                ForEach(Array("אבגדהוש"), id: \.self) { weekday in
                    Text(String(weekday)).font(AppTypography.font(.caption)).frame(width: cellWidth)
                }
            }
            ForEach(weeks.indices, id: \.self) { week in
                weekRow(weeks[week], cellWidth: cellWidth, compact: compact)
            }
        }
    }

    private func weekRow(_ week: [LearningCalendarDay?], cellWidth: CGFloat, compact: Bool) -> some View {
        let merged = week[5].map { friday in week[6].map(friday.sharesWeekendReview) ?? false } ?? false
        return HStack(spacing: 2) {
            ForEach(0..<(merged ? 6 : 7), id: \.self) { column in
                let second = merged && column == 5 ? week[6] : nil
                if let day = week[column], let second, !compact {
                    HStack(spacing: 2) {
                        cell(day, second: nil, compact: false).frame(width: cellWidth)
                        cell(second, second: nil, compact: false).frame(width: cellWidth)
                    }
                    .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 5))
                } else if let day = week[column] {
                    cell(day, second: second, compact: compact)
                        .frame(width: second == nil ? cellWidth : cellWidth * 2 + 2)
                } else {
                    Color.clear.frame(width: cellWidth, height: compact ? 57 : 76)
                        .accessibilityHidden(true)
                }
            }
        }
    }

    @ViewBuilder
    private func cell(_ day: LearningCalendarDay, second: LearningCalendarDay?, compact: Bool) -> some View {
        let label = CalendarDayLabel(day: day, second: second, compact: compact)
        if !compact, let target = day.readerTarget {
            Button {
                viewModel.activate(route: .calendarReader(target))
            } label: {
                label
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label.spokenLabel)
            .accessibilityHint("פתיחת הפרק")
            .accessibilityIdentifier("CalendarScheduledDay")
        } else {
            label
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label.spokenLabel)
        }
    }

    private func load() async {
        loadFailed = false
        do {
            let clock = viewModel.services.hebrewClock
            let catalog = try await viewModel.services.catalogService.loadCatalog(
                todayDateNumber: clock.todayDateNumber())
            calendar = try LearningCalendarViewModel(catalog: catalog, today: clock.todayDateNumber())
        } catch {
            loadFailed = true
        }
    }
}

extension LearningCalendarView {
    @MainActor
    private func refreshAcrossNightfall() async {
        let clock = viewModel.services.hebrewClock
        while !Task.isCancelled {
            // Use the same whole-second sample for the date and its next boundary.
            let now = Date(timeIntervalSince1970: Date().timeIntervalSince1970.rounded(.down))
            try? calendar?.refreshToday(clock.tzeitAwareHebrewParts(at: now).number)
            let next = clock.nextTzeit(after: now).addingTimeInterval(1)
            do {
                try await Task.sleep(nanoseconds: UInt64(max(0, next.timeIntervalSinceNow) * 1_000_000_000))
            } catch {
                return
            }
        }
    }
}

private struct CalendarDayLabel: View {
    let day: LearningCalendarDay
    let second: LearningCalendarDay?
    let compact: Bool

    private var days: [LearningCalendarDay] { [day] + (second.map { [$0] } ?? []) }
    private var review: Bool { day.schedule.status == .review }
    private var estimated: Bool { day.schedule.projected }
    private var source: String? { review ? day.reviewSummary : day.source }

    var spokenLabel: String {
        let dates = days.map { "\(HebrewDateCalendar.formattedDate($0.schedule.dateNumber)), \(gregorian($0))" }
        let assignment = source.map { review ? "חזרה: \($0)" : $0 } ?? "לא משובץ"
        return (dates + [assignment] + (estimated ? ["משוער"] : []) + (days.contains(where: \.isToday) ? ["היום"] : []))
            .joined(separator: ", ")
    }

    var body: some View {
        VStack(spacing: 1) {
            HStack(spacing: 2) {
                ForEach(days, id: \.schedule.dateNumber) { date in
                    VStack(spacing: 0) {
                        Text(HebrewNumerals.letters(for: date.schedule.dayOfMonth))
                            .font(calendarFont(weight: .semibold))
                        Text(gregorian(date)).environment(\.layoutDirection, .leftToRight)
                    }
                    .frame(maxWidth: .infinity)
                    .foregroundStyle(date.isToday ? Color.white : HomeColors.primaryText)
                    .background(date.isToday ? HomeColors.blue : Color.clear, in: RoundedRectangle(cornerRadius: 4))
                }
            }
            if review { Text("חזרה").font(calendarFont(weight: .semibold)) }
            if let source { Text(source).lineLimit(review ? nil : 2) }
            if estimated { Text("משוער").foregroundStyle(HomeColors.blue) }
        }
        .font(calendarFont())
        .minimumScaleFactor(0.65)
        .multilineTextAlignment(.center)
        .padding(2)
        .frame(maxWidth: .infinity, minHeight: compact ? 57 : 76, alignment: .top)
        .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 5))
    }

    private func calendarFont(weight: AppTypography.Weight = .regular) -> Font {
        compact
            ? AppTypography.font(size: 9, relativeTo: .caption2, weight: weight)
            : AppTypography.font(.caption2, weight: weight)
    }

    private func gregorian(_ day: LearningCalendarDay) -> String {
        var style = Date.FormatStyle.dateTime.month(.twoDigits).day(.twoDigits)
            .locale(Locale(identifier: "en_GB"))
        style.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
        style.calendar = Calendar(identifier: .gregorian)
        return day.gregorianDate.formatted(style)
    }
}

private struct CalendarPicker: View {
    let title: String
    let value: String
    let identifier: String
    let options: AnyView

    init<Options: View>(title: String, value: String, identifier: String, @ViewBuilder options: () -> Options) {
        self.title = title
        self.value = value
        self.identifier = identifier
        self.options = AnyView(options())
    }

    var body: some View {
        Menu {
            options
        } label: {
            Label {
                Text(value).font(AppTypography.font(.subheadline))
            } icon: {
                Image(systemName: "chevron.down").font(.subheadline)
            }
            .padding(.horizontal, 8)
            .frame(minHeight: 44)
        }
        .accessibilityLabel(title)
        .accessibilityValue(value)
        .accessibilityIdentifier(identifier)
    }
}

extension LearningCalendarMode {
    fileprivate var accessibilityID: String {
        switch self {
        case .month: return "CalendarModeMonth"
        case .year: return "CalendarModeYear"
        case .cycle: return "CalendarModeCycle"
        }
    }
}

extension StudyCycle {
    fileprivate var calendarTitle: String { projected ? "מחזור \(number) - משוער" : "מחזור \(number)" }
}

extension LearningCalendarViewModel {
    fileprivate var heading: String {
        switch mode {
        case .month: return month.fullTitle
        case .year: return "שנת \(LearningCalendarMonth.yearTitle(month.year))"
        case .cycle: return cycle.calendarTitle
        }
    }

    fileprivate func movementLabel(_ direction: Int) -> String {
        switch mode {
        case .month: return direction < 0 ? "החודש הקודם" : "החודש הבא"
        case .year: return direction < 0 ? "השנה הקודמת" : "השנה הבאה"
        case .cycle: return direction < 0 ? "המחזור הקודם" : "המחזור הבא"
        }
    }
}
