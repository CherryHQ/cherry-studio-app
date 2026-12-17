-keep class expo.modules.phonecontrol.PhoneControlHelperProcess {
    public static void main(java.lang.String[]);
}
-keep interface expo.modules.phonecontrol.IPhoneControlShell { *; }
-keep class expo.modules.phonecontrol.IPhoneControlShell$Stub { *; }
-keep class expo.modules.phonecontrol.IPhoneControlShell$Stub$Proxy { *; }
-keep class expo.modules.phonecontrol.HelperHandoffProvider { *; }
-keep class expo.modules.phonecontrol.PhoneControlModule { *; }
-keep class expo.modules.phonecontrol.PhoneControlPreviewView { *; }
-keep class expo.modules.phonecontrol.PhoneControlAccessibilityService { *; }
-keep class expo.modules.phonecontrol.PairingCodeReceiver { *; }
-keep class expo.modules.phonecontrol.PhoneControlBootReceiver { *; }

# libadb 3.1.1 loads its TLS provider by name and caches the client identity.
-keep class org.conscrypt.OpenSSLProvider { public <init>(); }
-keep class io.github.muntashirakon.adb.SslUtils {
    private static javax.net.ssl.SSLContext sslContext;
}
