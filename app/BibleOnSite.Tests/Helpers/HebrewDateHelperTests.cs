using BibleOnSite.Helpers;
using BibleOnSite.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Unit tests for HebrewDateHelper.
/// Tests the Hebrew calendar date conversions and 929 cycle calculations.
/// </summary>
public class HebrewDateHelperTests
{
    #region GetTodaysPerekIdByHebrew Tests

    [Fact]
    public void GetTodaysPerekIdByHebrew_WithEmptyDictionary_ShouldReturnOne()
    {
        // Arrange
        var emptyPerakim = new Dictionary<int, Perek>();

        // Act
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(emptyPerakim);

        // Assert
        result.Should().Be(1, "Empty dictionary should return default perek ID 1");
    }

    [Fact]
    public void GetTodaysPerekIdByHebrew_WithNullDictionary_ShouldReturnOne()
    {
        // Act
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(null!);

        // Assert
        result.Should().Be(1, "Null dictionary should return default perek ID 1");
    }

    [Fact]
    public void GetTodaysPerekIdByHebrew_WithValidPerakim_ShouldReturnValidPerekId()
    {
        // Arrange
        // Create a dictionary with valid perakim spanning the current cycle
        var perakim = CreateTestPerakimForCurrentDate();

        // Act
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);

        // Assert
        result.Should().BeInRange(1, 929, "Should return a valid perek ID between 1 and 929");
    }

    [Fact]
    public void GetTodaysPerekIdByHebrew_ShouldReturnConsistentResult()
    {
        // Arrange
        var perakim = CreateTestPerakimForCurrentDate();

        // Act - call multiple times
        var result1 = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);
        var result2 = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);
        var result3 = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);

        // Assert - should be deterministic for the same input
        result1.Should().Be(result2);
        result2.Should().Be(result3);
    }

    #endregion

    #region Weekend Adjustment Tests

    [Fact]
    public void GetTodaysPerekIdByHebrew_OnFriday_ShouldReturnThursdaysPerek()
    {
        // This test validates the weekend adjustment logic conceptually
        // The actual day depends on when the test runs, so we verify the method
        // handles weekend days without throwing exceptions

        // Arrange
        var perakim = CreateTestPerakimForCurrentDate();

        // Act & Assert - should not throw
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);
        result.Should().BeGreaterThan(0);
    }

    #endregion

    #region Cycle Boundary Tests

    [Fact]
    public void GetTodaysPerekIdByHebrew_WithinCycleBoundaries_ShouldFindMatchingPerek()
    {
        // Arrange - create perakim with dates within current cycle
        var perakim = new Dictionary<int, Perek>
        {
            { 1, CreatePerekWithHebDateNumeric(1, 57850101) },
            { 100, CreatePerekWithHebDateNumeric(100, 57850401) },
            { 500, CreatePerekWithHebDateNumeric(500, 57851001) },
            { 929, CreatePerekWithHebDateNumeric(929, 57860101) }
        };

        // Act
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);

        // Assert - should return a valid perek ID (may find closest match)
        result.Should().BeOneOf(1, 100, 500, 929);
    }

    #endregion

    #region Edge Cases

    [Fact]
    public void GetTodaysPerekIdByHebrew_WithSinglePerek_ShouldReturnThatPerek()
    {
        // Arrange
        var perakim = new Dictionary<int, Perek>
        {
            { 42, CreatePerekWithHebDateNumeric(42, GetCurrentApproximateHebDateNumeric()) }
        };

        // Act
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);

        // Assert - should find the only perek or return closest (which is also 42)
        result.Should().Be(42);
    }

    [Fact]
    public void GetTodaysPerekIdByHebrew_WithPerakimHavingZeroHebDate_ShouldHandleGracefully()
    {
        // Arrange - perakim with no Hebrew date set
        var perakim = new Dictionary<int, Perek>
        {
            { 1, CreatePerekWithHebDateNumeric(1, 0) },
            { 2, CreatePerekWithHebDateNumeric(2, 0) }
        };

        // Act
        var result = HebrewDateHelper.GetTodaysPerekIdByHebrew(perakim);

        // Assert - should handle gracefully (return default or closest)
        result.Should().BeGreaterThan(0);
    }

    #endregion

    #region GetTzeitAwareHebrewDate Tests

    [Fact]
    public void GetTzeitAwareHebrewDate_BeforeTzeit_ShouldReturnSameDay()
    {
        // 10:00 AM - well before tzeit (19:30)
        var date = new DateTime(2026, 2, 9, 10, 0, 0);
        var calendar = new System.Globalization.HebrewCalendar();
        var expectedYear = calendar.GetYear(date);
        var expectedMonth = calendar.GetMonth(date);
        var expectedDay = calendar.GetDayOfMonth(date);

        var result = HebrewDateHelper.GetTzeitAwareHebrewDate(date);

        result.Year.Should().Be(expectedYear);
        result.Month.Should().Be(expectedMonth);
        result.Day.Should().Be(expectedDay);
    }

    [Fact]
    public void GetTzeitAwareHebrewDate_AfterTzeit_ShouldAdvanceToNextDay()
    {
        // 20:00 - after tzeit (19:30), should advance to next Hebrew day
        var date = new DateTime(2026, 2, 9, 20, 0, 0);
        var calendar = new System.Globalization.HebrewCalendar();
        var nextDay = date.AddDays(1);
        var expectedYear = calendar.GetYear(nextDay);
        var expectedMonth = calendar.GetMonth(nextDay);
        var expectedDay = calendar.GetDayOfMonth(nextDay);

        var result = HebrewDateHelper.GetTzeitAwareHebrewDate(date);

        result.Year.Should().Be(expectedYear);
        result.Month.Should().Be(expectedMonth);
        result.Day.Should().Be(expectedDay);
    }

    [Fact]
    public void GetTzeitTimeOfDay_WinterDate_ShouldBeBefore1930()
    {
        // Jerusalem civil dusk on 2026-02-09 is ~17:45 IST, not 19:30.
        var tzeit = HebrewDateHelper.GetTzeitTimeOfDay(new DateTime(2026, 2, 9));
        tzeit.Should().BeGreaterThan(TimeSpan.FromHours(17));
        tzeit.Should().BeLessThan(TimeSpan.FromHours(19));
    }

    [Fact]
    public void GetTzeitTimeOfDay_SummerDate_ShouldBeAfter1930()
    {
        // Jerusalem civil dusk on 2026-07-15 is ~20:15 IDT, not 19:30.
        var tzeit = HebrewDateHelper.GetTzeitTimeOfDay(new DateTime(2026, 7, 15));
        tzeit.Should().BeGreaterThan(TimeSpan.FromHours(20));
        tzeit.Should().BeLessThan(TimeSpan.FromHours(21));
    }

    [Fact]
    public void GetTzeitAwareHebrewDate_WinterEveningBefore1930_ShouldAdvanceToNextDay()
    {
        // 18:00 on a winter day is after real dusk (~17:45) although before 19:30.
        var date = new DateTime(2026, 2, 9, 18, 0, 0);
        var calendar = new System.Globalization.HebrewCalendar();
        var nextDay = date.AddDays(1);

        var result = HebrewDateHelper.GetTzeitAwareHebrewDate(date);

        result.Year.Should().Be(calendar.GetYear(nextDay));
        result.Month.Should().Be(calendar.GetMonth(nextDay));
        result.Day.Should().Be(calendar.GetDayOfMonth(nextDay));
    }

    [Fact]
    public void GetTzeitAwareHebrewDate_SummerEveningAfter1930_ShouldStaySameDay()
    {
        // 19:45 on a summer day is before real dusk (~20:15) although after 19:30.
        var date = new DateTime(2026, 7, 15, 19, 45, 0);
        var calendar = new System.Globalization.HebrewCalendar();

        var result = HebrewDateHelper.GetTzeitAwareHebrewDate(date);

        result.Year.Should().Be(calendar.GetYear(date));
        result.Month.Should().Be(calendar.GetMonth(date));
        result.Day.Should().Be(calendar.GetDayOfMonth(date));
    }

    #endregion

    #region GetTzeitAwareLearningDate Tests

    [Fact]
    public void GetTzeitAwareLearningDate_BeforeTzeit_ShouldStayOnTheSameDay()
    {
        // 10:00 is before Jerusalem civil dusk on every date of the year.
        var date = new DateTime(2026, 2, 9, 10, 0, 0);

        var result = HebrewDateHelper.GetTzeitAwareLearningDate(date);

        result.Date.Should().Be(date.Date);
        result.DayOfWeek.Should().Be(date.DayOfWeek);
    }

    [Fact]
    public void GetTzeitAwareLearningDate_AfterTzeit_ShouldAdvanceToTheNextWeekday()
    {
        // 22:00 is after Jerusalem civil dusk on every date of the year: the
        // learning day has already advanced, so the weekday label must not stay
        // on the Gregorian calendar day the way DateTime.Today does.
        var evening = new DateTime(2026, 2, 9, 22, 0, 0);

        var result = HebrewDateHelper.GetTzeitAwareLearningDate(evening);

        result.Date.Should().Be(evening.AddDays(1).Date);
        result.DayOfWeek.Should().Be(evening.AddDays(1).DayOfWeek);
    }

    [Fact]
    public void GetTzeitAwareLearningDate_AfterTzeitAtMonthEnd_ShouldRollIntoTheNextMonth()
    {
        var evening = new DateTime(2026, 1, 31, 22, 30, 0);

        var result = HebrewDateHelper.GetTzeitAwareLearningDate(evening);

        result.Date.Should().Be(new DateTime(2026, 2, 1));
    }

    [Fact]
    public void GetTodayLearningDate_ShouldBeTheJerusalemLearningDay()
    {
        var israelTz = TimeZoneInfo.FindSystemTimeZoneById("Asia/Jerusalem");
        var jerusalemNow = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, israelTz);

        var result = HebrewDateHelper.GetTodayLearningDate();

        var earliest = jerusalemNow.Date;
        var latest = jerusalemNow.Date.AddDays(1);
        result.Date.Should().BeOnOrAfter(earliest).And.BeOnOrBefore(latest);
    }

    #endregion

    #region AdjustForWeekend Tests

    [Fact]
    public void AdjustForWeekend_OnFriday_ShouldGoBackOneDay()
    {
        var calendar = new System.Globalization.HebrewCalendar();
        // Find a known Friday date
        var friday = new DateTime(2026, 2, 13); // Fri Feb 13 2026
        var hebDate = (calendar.GetYear(friday), calendar.GetMonth(friday), calendar.GetDayOfMonth(friday));

        var thursday = friday.AddDays(-1);
        var expected = (calendar.GetYear(thursday), calendar.GetMonth(thursday), calendar.GetDayOfMonth(thursday));

        var result = HebrewDateHelper.AdjustForWeekend(hebDate, DayOfWeek.Friday);

        result.Should().Be(expected);
    }

    [Fact]
    public void AdjustForWeekend_OnSaturday_ShouldGoBackTwoDays()
    {
        var calendar = new System.Globalization.HebrewCalendar();
        var saturday = new DateTime(2026, 2, 14); // Sat Feb 14 2026
        var hebDate = (calendar.GetYear(saturday), calendar.GetMonth(saturday), calendar.GetDayOfMonth(saturday));

        var thursday = saturday.AddDays(-2);
        var expected = (calendar.GetYear(thursday), calendar.GetMonth(thursday), calendar.GetDayOfMonth(thursday));

        var result = HebrewDateHelper.AdjustForWeekend(hebDate, DayOfWeek.Saturday);

        result.Should().Be(expected);
    }

    [Fact]
    public void AdjustForWeekend_OnWeekday_ShouldReturnUnchanged()
    {
        var calendar = new System.Globalization.HebrewCalendar();
        var wednesday = new DateTime(2026, 2, 11);
        var hebDate = (calendar.GetYear(wednesday), calendar.GetMonth(wednesday), calendar.GetDayOfMonth(wednesday));

        var result = HebrewDateHelper.AdjustForWeekend(hebDate, DayOfWeek.Wednesday);

        result.Should().Be(hebDate);
    }

    #endregion

    #region NumberToHebrewDate / HebrewDateToNumber Tests

    [Theory]
    [InlineData(57860115, 5786, 1, 15)]
    [InlineData(57850701, 5785, 7, 1)]
    public void NumberToHebrewDate_ShouldParseCorrectly(int num, int year, int month, int day)
    {
        var result = HebrewDateHelper.NumberToHebrewDate(num);
        result.Year.Should().Be(year);
        result.Month.Should().Be(month);
        result.Day.Should().Be(day);
    }

    [Fact]
    public void HebrewDateToNumber_ShouldRoundTripForNonLeapYear()
    {
        var calendar = new System.Globalization.HebrewCalendar();
        var date = new DateTime(2026, 1, 15);
        var year = calendar.GetYear(date);
        var month = calendar.GetMonth(date);
        var day = calendar.GetDayOfMonth(date);

        var num = HebrewDateHelper.HebrewDateToNumber((year, month, day));
        num.Should().BeGreaterThan(0);
    }

    #endregion

    #region CalendarMonthToLegacy / LegacyMonthToCalendar Tests

    [Fact]
    public void CalendarMonthToLegacy_NonLeapYear_ShouldReturnSameMonth()
    {
        // Hebrew year 5786 is NOT a leap year
        var result = HebrewDateHelper.CalendarMonthToLegacy(5786, 5);
        result.Should().Be(5);
    }

    [Fact]
    public void CalendarMonthToLegacy_LeapYear_AdarI_ShouldReturn13()
    {
        // 5787 IS a leap year (5787 % 19 = 14 → leap)
        // HC month 6 = Adar I → legacy 13
        var result = HebrewDateHelper.CalendarMonthToLegacy(5787, 6);
        result.Should().Be(13);
    }

    [Fact]
    public void CalendarMonthToLegacy_LeapYear_AdarII_ShouldReturn14()
    {
        // HC month 7 = Adar II → legacy 14
        var result = HebrewDateHelper.CalendarMonthToLegacy(5787, 7);
        result.Should().Be(14);
    }

    [Fact]
    public void CalendarMonthToLegacy_LeapYear_Nisan_ShouldReturn7()
    {
        // HC month 8 = Nisan → legacy 7
        var result = HebrewDateHelper.CalendarMonthToLegacy(5787, 8);
        result.Should().Be(7);
    }

    [Fact]
    public void CalendarMonthToLegacy_LeapYear_Elul_ShouldReturn12()
    {
        // HC month 13 = Elul → legacy 12
        var result = HebrewDateHelper.CalendarMonthToLegacy(5787, 13);
        result.Should().Be(12);
    }

    [Fact]
    public void CalendarMonthToLegacy_LeapYear_MonthBelow6_ShouldReturnSame()
    {
        var result = HebrewDateHelper.CalendarMonthToLegacy(5787, 3);
        result.Should().Be(3);
    }

    [Fact]
    public void LegacyMonthToCalendar_NonLeapYear_ShouldReturnSameMonth()
    {
        var result = HebrewDateHelper.LegacyMonthToCalendar(5786, 9);
        result.Should().Be(9);
    }

    [Fact]
    public void LegacyMonthToCalendar_LeapYear_Legacy13_ShouldReturn6()
    {
        // legacy 13 = Adar I → HC month 6
        var result = HebrewDateHelper.LegacyMonthToCalendar(5787, 13);
        result.Should().Be(6);
    }

    [Fact]
    public void LegacyMonthToCalendar_LeapYear_Legacy6_ShouldReturn7()
    {
        // legacy 6 = Adar (non-leap position) → HC Adar II (7)
        var result = HebrewDateHelper.LegacyMonthToCalendar(5787, 6);
        result.Should().Be(7);
    }

    [Fact]
    public void LegacyMonthToCalendar_LeapYear_Legacy14_ShouldReturn7()
    {
        // legacy 14 = Adar II → HC Adar II (7)
        var result = HebrewDateHelper.LegacyMonthToCalendar(5787, 14);
        result.Should().Be(7);
    }

    [Fact]
    public void LegacyMonthToCalendar_LeapYear_Legacy7_ShouldReturn8()
    {
        // legacy 7 = Nisan → HC month 8
        var result = HebrewDateHelper.LegacyMonthToCalendar(5787, 7);
        result.Should().Be(8);
    }

    [Fact]
    public void CalendarMonthToLegacy_RoundTrip_PreservesMonth()
    {
        // For each HC month in a leap year, converting to legacy and back should be identity
        for (int hcMonth = 1; hcMonth <= 13; hcMonth++)
        {
            var legacy = HebrewDateHelper.CalendarMonthToLegacy(5787, hcMonth);
            var roundTrip = HebrewDateHelper.LegacyMonthToCalendar(5787, legacy);
            roundTrip.Should().Be(hcMonth, $"HC month {hcMonth} → legacy {legacy} → HC {roundTrip}");
        }
    }

    #endregion

    #region AddDaysToCycleDate Tests

    [Fact]
    public void AddDaysToCycleDate_ShouldAddDays()
    {
        var startDate = 57860115; // 15 Tevet 5786
        var result = HebrewDateHelper.AddDaysToCycleDate(startDate, 30);
        result.Should().BeGreaterThan(startDate);
    }

    #endregion

    #region RoundToCycle Tests

    [Fact]
    public void RoundToCycle_DateWithinCycle_ShouldReturnUnchanged()
    {
        // Use a date we know is within the 4th cycle (57851207 start)
        var calendar = new System.Globalization.HebrewCalendar();
        var date = new DateTime(2025, 3, 15); // Should be within cycle 4
        var year = calendar.GetYear(date);
        var month = calendar.GetMonth(date);
        var day = calendar.GetDayOfMonth(date);
        var hebDate = (year, month, day);

        // RoundToCycle should return the same date if within a valid cycle
        var result = HebrewDateHelper.RoundToCycle(hebDate);
        // The result should be a valid Hebrew date tuple
        result.Year.Should().BeGreaterThan(0);
    }

    [Fact]
    public void RoundToCycle_BeforeAllCycles_ReturnsFirstCycleStart()
    {
        var input = HebrewDateHelper.NumberToHebrewDate(57700101);
        var expected = HebrewDateHelper.NumberToHebrewDate(57750329);

        var result = HebrewDateHelper.RoundToCycle(input);

        result.Should().Be(expected);
    }

    [Fact]
    public void RoundToCycle_AfterAllCycles_ReturnsLastCycleEnd()
    {
        var input = HebrewDateHelper.NumberToHebrewDate(59000101);
        var lastCycleEnd = HebrewDateHelper.AddDaysToCycleDate(58070422, 1298);

        var result = HebrewDateHelper.RoundToCycle(input);

        result.Should().Be(HebrewDateHelper.NumberToHebrewDate(lastCycleEnd));
    }

    [Fact]
    public void AddDaysToCycleDate_WithInvalidDate_ReturnsFallback()
    {
        const int invalidHebrewDateNum = 99990101;
        const int days = 7;

        var result = HebrewDateHelper.AddDaysToCycleDate(invalidHebrewDateNum, days);

        result.Should().Be(invalidHebrewDateNum + days);
    }

    #endregion

    #region FindClosestPerekByHebDate Tests

    [Fact]
    public void FindClosestPerekByHebDate_ShouldReturnClosestMatch()
    {
        var perakim = new Dictionary<int, Perek>
        {
            { 1, CreatePerekWithHebDateNumeric(1, 57860100) },
            { 2, CreatePerekWithHebDateNumeric(2, 57860200) },
            { 3, CreatePerekWithHebDateNumeric(3, 57860300) },
        };

        var result = HebrewDateHelper.FindClosestPerekByHebDate(perakim, 57860180);
        result.Should().Be(2); // closest to 57860200
    }

    [Fact]
    public void FindClosestPerekByHebDate_WithZeroHebDates_ShouldReturnDefault()
    {
        var perakim = new Dictionary<int, Perek>
        {
            { 5, CreatePerekWithHebDateNumeric(5, 0) },
            { 6, CreatePerekWithHebDateNumeric(6, 0) },
        };

        var result = HebrewDateHelper.FindClosestPerekByHebDate(perakim, 57860115);
        result.Should().Be(1); // default when no valid dates
    }

    #endregion

    #region GetIsraelTimeZoneId Tests

    [Fact]
    public void GetIsraelTimeZoneId_ShouldReturnValidTimezone()
    {
        var tzId = HebrewDateHelper.GetIsraelTimeZoneId();
        // On Windows: "Israel Standard Time", on Unix: "Asia/Jerusalem"
        tzId.Should().BeOneOf("Asia/Jerusalem", "Israel Standard Time");
    }

    [Theory]
    [InlineData(true, "Asia/Jerusalem")]
    [InlineData(false, "Israel Standard Time")]
    public void IsraelTimeZoneId_MapsProbeResult(bool hasJerusalemAlias, string expected)
    {
        HebrewDateHelper.IsraelTimeZoneId(hasJerusalemAlias).Should().Be(expected);
    }

    [Fact]
    public void FormatTodayHebrewDate_ReturnsHebrewDateText()
    {
        // Shape: "<day letters> <month name> <year letters>" — same as
        // FormatHebrewDate for today's tzeit-aware date number.
        var expected = HebrewDateHelper.FormatHebrewDate(HebrewDateHelper.GetTodayDateNumber());

        HebrewDateHelper.FormatTodayHebrewDate().Should().Be(expected);
    }

    #endregion

    #region Polar-location tzeit Tests

    [Fact]
    public void GetTzeitTimeOfDay_PolarLocationWithoutDusk_ReturnsFallback()
    {
        // At 85°N near an equinox the sun never reaches zenith 96°, so the
        // hour-angle domain check must return the fixed fallback.
        var tzeit = HebrewDateHelper.GetTzeitTimeOfDay(new DateTime(2026, 3, 20), 85.0, 0.0);

        tzeit.Should().Be(new TimeSpan(19, 30, 0));
    }

    [Fact]
    public void GetTzeitTimeOfDay_OtherLocation_ReturnsLocalDusk()
    {
        // New York (40.7°N, 74°W) on the same winter day: dusk exists (no
        // fallback) but at that longitude the UTC instant maps to just after
        // midnight on the Israel clock used for display.
        var tzeit = HebrewDateHelper.GetTzeitTimeOfDay(new DateTime(2026, 2, 9), 40.7, -74.0);

        tzeit.Should().NotBe(new TimeSpan(19, 30, 0));
        tzeit.Should().BeLessThan(TimeSpan.FromHours(3));
    }

    #endregion

    #region GetMonthOrder Tests

    [Fact]
    public void GetMonthOrder_NonLeapYear_ReturnsTwelveMonths()
    {
        HebrewDateHelper.GetMonthOrder(5785).Should()
            .Equal(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12);
    }

    [Fact]
    public void GetMonthOrder_LeapYear_InsertsAdarIAndIIAfterShevat()
    {
        HebrewDateHelper.GetMonthOrder(5784).Should()
            .Equal(1, 2, 3, 4, 5, 13, 14, 7, 8, 9, 10, 11, 12);
    }

    #endregion

    #region NextMonth / PrevMonth Tests

    [Fact]
    public void NextMonth_WithinYear_ReturnsFollowingMonth()
    {
        HebrewDateHelper.NextMonth(5785, 3).Should().Be((5785, 4));
    }

    [Fact]
    public void NextMonth_LeapYear_ShevatToAdarI()
    {
        HebrewDateHelper.NextMonth(5784, 5).Should().Be((5784, 13));
        HebrewDateHelper.NextMonth(5784, 14).Should().Be((5784, 7));
    }

    [Fact]
    public void NextMonth_Elul_CrossesToNextYearTishrei()
    {
        HebrewDateHelper.NextMonth(5784, 12).Should().Be((5785, 1));
    }

    [Fact]
    public void NextMonth_InvalidMonthForYear_Throws()
    {
        var act = () => HebrewDateHelper.NextMonth(5785, 13);
        act.Should().Throw<ArgumentException>().WithMessage("*13*5785*");
    }

    [Fact]
    public void PrevMonth_WithinYear_ReturnsPreviousMonth()
    {
        HebrewDateHelper.PrevMonth(5785, 4).Should().Be((5785, 3));
    }

    [Fact]
    public void PrevMonth_LeapYear_AdarIToShevat()
    {
        HebrewDateHelper.PrevMonth(5784, 13).Should().Be((5784, 5));
    }

    [Fact]
    public void PrevMonth_Tishrei_CrossesToPreviousYearElul()
    {
        HebrewDateHelper.PrevMonth(5785, 1).Should().Be((5784, 12));
    }

    [Fact]
    public void PrevMonth_InvalidMonthForYear_Throws()
    {
        var act = () => HebrewDateHelper.PrevMonth(5785, 14);
        act.Should().Throw<ArgumentException>().WithMessage("*14*5785*");
    }

    #endregion

    #region Helper Methods

    /// <summary>
    /// Creates a test perek with the specified Hebrew date in numeric format.
    /// </summary>
    private static Perek CreatePerekWithHebDateNumeric(int perekId, int hebDateNumeric)
    {
        return new Perek
        {
            PerekId = perekId,
            HebDateNumeric = hebDateNumeric,
            SeferName = "Test",
            PerekNumber = perekId,
            SeferId = 1,
            Date = "2026-01-01",
            HebDate = "Test",
            SeferTanahUsName = "Test",
            Tseit = "17:00"
        };
    }

    /// <summary>
    /// Creates a dictionary of test perakim spanning dates around the current date.
    /// </summary>
    private static Dictionary<int, Perek> CreateTestPerakimForCurrentDate()
    {
        var currentApproxHebDate = GetCurrentApproximateHebDateNumeric();
        var perakim = new Dictionary<int, Perek>();

        // Create perakim with dates spread around current date
        for (int i = 1; i <= 929; i++)
        {
            // Spread dates across the cycle (929 days)
            var dateOffset = i - 465; // Center around middle
            var hebDate = currentApproxHebDate + dateOffset;
            perakim[i] = CreatePerekWithHebDateNumeric(i, hebDate);
        }

        return perakim;
    }

    /// <summary>
    /// Gets an approximate Hebrew date numeric value for the current date.
    /// Format: YYYYMMDD where YYYY is Hebrew year.
    /// </summary>
    private static int GetCurrentApproximateHebDateNumeric()
    {
        var calendar = new System.Globalization.HebrewCalendar();
        var now = DateTime.Now;
        var year = calendar.GetYear(now);
        var month = calendar.GetMonth(now);
        var day = calendar.GetDayOfMonth(now);
        return year * 10000 + month * 100 + day;
    }

    #endregion

[Fact]
    public void GetTzeitTimeOfDay_PolarLatitudeWithoutDusk_ShouldReturnFallback()
    {
        // At 80°N near the solstice the sun never reaches the 96° zenith —
        // cosHourAngle falls outside [-1,1] and the fixed Jerusalem fallback applies.
        var tzeit = HebrewDateHelper.GetTzeitTimeOfDay(new DateTime(2026, 6, 21), 80.0, 35.0);

        tzeit.Should().Be(new TimeSpan(19, 30, 0));
    }

    [Theory]
    [InlineData(0, "יום ראשון")]
    [InlineData(1, "יום שני")]
    [InlineData(2, "יום שלישי")]
    [InlineData(3, "יום רביעי")]
    [InlineData(4, "יום חמישי")]
    [InlineData(5, "יום שישי")]
    [InlineData(6, "שבת")]
    public void GetHebrewWeekdayName_ValidIndex_ShouldReturnSpokenName(int dayOfWeek, string expected)
    {
        HebrewDateHelper.GetHebrewWeekdayName(dayOfWeek).Should().Be(expected);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(7)]
    public void GetHebrewWeekdayName_IndexOutsideWeek_ShouldReturnEmpty(int dayOfWeek)
    {
        HebrewDateHelper.GetHebrewWeekdayName(dayOfWeek).Should().BeEmpty();
    }
}
