package com.tanah.daily929.dev.shell.home

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

internal enum class HomeIcon(path: String) {
    Book(
        "M12 7C9 4 5 4 2 5V19C5 18 9 18 12 21C15 18 19 18 22 19V5C19 4 15 4 12 7Z" +
            "M4 7C6 6.5 9 7 11 8.5V18C9 17 6 16.5 4 17ZM20 7V17C18 16.5 15 17 13 18V8.5C15 7 18 6.5 20 7Z",
    ),
    Calendar("M5 4H7V2H9V4H15V2H17V4H19Q21 4 21 6V20Q21 22 19 22H5Q3 22 3 20V6Q3 4 5 4ZM5 9V20H19V9ZM7 11H11V15H7Z"),
    World(
        "M12 2A10 10 0 1 0 12 22A10 10 0 1 0 12 2ZM4.3 10H8Q8.2 7 9.5 4.4Q5.5 5.7 4.3 10Z" +
            "M4.3 14Q5.5 18.3 9.5 19.6Q8.2 17 8 14ZM10 10H14Q13.7 6.5 12 4.5Q10.3 6.5 10 10Z" +
            "M10 14Q10.3 17.5 12 19.5Q13.7 17.5 14 14ZM16 10H19.7Q18.5 5.7 14.5 4.4Q15.8 7 16 10Z" +
            "M16 14Q15.8 17 14.5 19.6Q18.5 18.3 19.7 14Z",
    ),
    Person("M12 4A4 4 0 1 0 12 12A4 4 0 1 0 12 4ZM4 20V18C4 15.5 9 14 12 14S20 15.5 20 18V20Z"),
    Mail("M4 4H20Q22 4 22 6V18Q22 20 20 20H4Q2 20 2 18V6Q2 4 4 4ZM4 6V8L12 13L20 8V6L12 11Z"),
    Chat("M4 3H20Q22 3 22 5V17Q22 19 20 19H7L2 23V5Q2 3 4 3ZM6 8V10H18V8ZM6 13V15H15V13Z"),
    Heart(
        "M12 21L10.55 19.68C5.4 15 2 11.9 2 8.1C2 5 4.4 3 7.5 3C9.2 3 10.9 3.8 12 5.1" +
            "C13.1 3.8 14.8 3 16.5 3C19.6 3 22 5 22 8.1C22 11.9 18.6 15 13.45 19.68Z",
    ),
    Document("M6 2H14L20 8V20Q20 22 18 22H6Q4 22 4 20V4Q4 2 6 2ZM13 4V9H18ZM8 12V14H16V12ZM8 16V18H16V16Z"),
    Arrow("M20 11V13H7.83L13.42 18.59L12 20L4 12L12 4L13.42 5.41L7.83 11Z"),
    ;

    val vector: ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
        .addPath(
            pathData = PathParser().parsePathString(path).toNodes(),
            pathFillType = PathFillType.EvenOdd,
            fill = SolidColor(Color.Black),
        )
        .build()
}
