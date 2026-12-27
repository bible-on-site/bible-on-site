# R8 / ProGuard release shrink rules for Bible On Site Android (production lane).
# Keep stack-trace line numbers and source filenames for crash diagnostics.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Preserve Kotlin metadata and runtime reflection markers used by Jetpack/Compose/Coroutines.
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod

# Keep custom AndroidX/View constructors invoked by layout inflation if any are referenced by XML.
-keepclasseswithmembers class * extends android.view.View {
    public <init>(android.content.Context);
    public <init>(android.content.Context, android.util.AttributeSet);
    public <init>(android.content.Context, android.util.AttributeSet, int);
}

# Keep Kotlin serialization / parcelable / reflection entry points if present on classpath.
-keepclassmembers class * implements android.os.Parcelable {
    public static final ** CREATOR;
}

# Preserve resource entry names accessed via Resources.getResourceEntryName() for automation IDs.
-keepclassmembers class com.tanah.daily929.dev.R$id {
    public static <fields>;
}
