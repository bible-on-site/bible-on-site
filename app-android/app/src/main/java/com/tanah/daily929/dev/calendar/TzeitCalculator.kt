package com.tanah.daily929.dev.calendar

import kotlin.math.PI
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.tan

/**
 * NOAA-approximation solar civil dusk (zenith 96°) — the arithmetic core of
 * the tzeit boundary after which the Hebrew learning day rolls to the next
 * date. Direct port of the reference implementation's solar computation.
 * Results are UTC minutes-of-day; converting them into Jerusalem-local clock
 * time is the resolver's timezone concern.
 */
object TzeitCalculator {
    /** Jerusalem latitude used by the reference implementation. */
    const val JERUSALEM_LATITUDE = 31.778

    /** Jerusalem longitude used by the reference implementation. */
    const val JERUSALEM_LONGITUDE = 35.235

    /** Fallback dusk time-of-day in minutes when the solar computation has no solution. */
    const val FALLBACK_TZEIT_MINUTES = 1170.0

    private const val ZENITH_DEGREES = 96.0
    private const val SOLAR_NOON_UTC_MINUTES = 720.0
    private const val LONGITUDE_CORRECTION_FACTOR = 4.0
    private const val HOURS_PER_DAY = 24.0
    private const val DAY_OF_YEAR_OFFSET = 1
    private const val GAMMA_HOUR_GUESS = 18
    private const val GAMMA_NOON = 12
    private const val DAYS_IN_YEAR_APPROX = 365.0

    /**
     * Civil dusk in UTC minutes after the UTC midnight of the day with the
     * given [dayOfYear] (1-based). Near-polar inputs with no dusk solution
     * degrade to the reference fallback, which Jerusalem never reaches.
     */
    fun tzeitUtcMinutes(
        dayOfYear: Int,
        latitude: Double = JERUSALEM_LATITUDE,
        longitude: Double = JERUSALEM_LONGITUDE,
    ): Double {
        val gamma = 2 * PI / DAYS_IN_YEAR_APPROX *
            (dayOfYear - DAY_OF_YEAR_OFFSET + (GAMMA_HOUR_GUESS - GAMMA_NOON) / HOURS_PER_DAY)
        val equationOfTimeMinutes = 229.18 * (0.000075 + 0.001868 * cos(gamma) -
            0.032077 * sin(gamma) - 0.014615 * cos(2 * gamma) - 0.040849 * sin(2 * gamma))
        val declination = 0.006918 - 0.399912 * cos(gamma) + 0.070257 * sin(gamma) -
            0.006758 * cos(2 * gamma) + 0.000907 * sin(2 * gamma) -
            0.002697 * cos(3 * gamma) + 0.00148 * sin(3 * gamma)
        val latitudeRadians = latitude * PI / 180.0
        val cosHourAngle = cos(ZENITH_DEGREES * PI / 180.0) /
            (cos(latitudeRadians) * cos(declination)) -
            tan(latitudeRadians) * tan(declination)
        if (cosHourAngle > 1 || cosHourAngle < -1) {
            return FALLBACK_TZEIT_MINUTES
        }
        val hourAngleDegrees = Math.toDegrees(acos(cosHourAngle))
        return SOLAR_NOON_UTC_MINUTES - LONGITUDE_CORRECTION_FACTOR *
            (longitude - hourAngleDegrees) - equationOfTimeMinutes
    }
}
