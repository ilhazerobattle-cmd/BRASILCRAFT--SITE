#!/usr/bin/env python3
"""BrasilCraft Site APK — app do site ao vivo (WebView).
Atualizar: suba VERSION_CODE, rode este script, instale por cima.
Mesmo pacote + mesma chave = login/dados ficam."""
import os, shutil, subprocess, secrets, string
from PIL import Image

BASE = os.path.expanduser("~/workspace/apps-brasilcraft-site-apk")
OUT = os.path.expanduser("~/workspace/your_files/BrasilCraft-Site.apk")
SDK = os.path.expanduser("~/workspace/android-toolchain/sdk")
BT = os.path.join(SDK, "build-tools/34.0.0")
JDK = os.path.expanduser("~/workspace/android-toolchain/jdk/bin")
KEYS = os.path.expanduser("~/workspace/android-toolchain/keys")
KS = os.path.join(KEYS, "brasilcraft-site.keystore")
KSPASS = os.path.join(KEYS, "brasilcraft-site.pass")
VERSION_CODE = 1
VERSION_NAME = "1.0 site-apk 18/12"

def run(cmd):
    print("+", " ".join(cmd))
    env = dict(os.environ)
    env["PATH"] = JDK + ":" + env.get("PATH", "")
    env["JAVA_HOME"] = os.path.expanduser("~/workspace/android-toolchain/jdk")
    subprocess.run(cmd, check=True, env=env)

os.makedirs(os.path.join(BASE, "res/values"), exist_ok=True)
os.makedirs(os.path.join(BASE, "assets"), exist_ok=True)
open(os.path.join(BASE, "AndroidManifest.xml"), "w").write(f"""<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.gilberto.brasilcraftsite"
    android:versionCode="{VERSION_CODE}"
    android:versionName="{VERSION_NAME}">
    <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="34"/>
    <uses-permission android:name="android.permission.INTERNET"/>
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>
    <application android:label="@string/app_name" android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:theme="@android:style/Theme.Material.NoActionBar"
        android:usesCleartextTraffic="false" android:allowBackup="true">
        <activity android:name=".MainActivity" android:exported="true"
            android:screenOrientation="sensorPortrait"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
    </application>
</manifest>
""")
open(os.path.join(BASE, "res/values/strings.xml"), "w").write(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>'
    '<string name="app_name">BrasilCraft Site</string></resources>\n')

# Ícone = capa do Brasilcraft
capa = Image.open(os.path.expanduser("~/workspace/your_files/brasilcraft-capa.jpg")).convert("RGB")
w, h = capa.size
side = min(w, h)
capa = capa.crop(((w-side)//2, (h-side)//2, (w+side)//2, (h+side)//2))
for dens, size in [("mdpi",48),("hdpi",72),("xhdpi",96),("xxhdpi",144),("xxxhdpi",192)]:
    p = os.path.join(BASE, f"res/mipmap-{dens}")
    os.makedirs(p, exist_ok=True)
    capa.resize((size, size), Image.LANCZOS).save(os.path.join(p, "ic_launcher.png"))

build = os.path.join(BASE, "build")
if os.path.exists(build): shutil.rmtree(build)
os.makedirs(build)
run([os.path.join(BT,"aapt2"), "compile", "--dir", os.path.join(BASE,"res"),
     "-o", os.path.join(build,"res.zip")])
run([os.path.join(BT,"aapt2"), "link", "-o", os.path.join(build,"unsigned.apk"),
     "-I", os.path.join(SDK,"platforms/android-34/android.jar"),
     "--manifest", os.path.join(BASE,"AndroidManifest.xml"),
     "-A", os.path.join(BASE,"assets"),
     os.path.join(build,"res.zip")])
classes = os.path.join(build,"classes"); os.makedirs(classes)
src = os.path.join(BASE, "src/com/gilberto/brasilcraftsite/MainActivity.java")
run([os.path.join(JDK,"javac"), "-source","8","-target","8",
     "-cp", os.path.join(SDK,"platforms/android-34/android.jar"),
     "-d", classes, src])
dex = os.path.join(build,"dex"); os.makedirs(dex)
run([os.path.join(BT,"d8"), "--lib", os.path.join(SDK,"platforms/android-34/android.jar"),
     "--output", dex] + [os.path.join(root,f) for root,_,fs in os.walk(classes) for f in fs if f.endswith(".class")])
run(["zip","-j", os.path.join(build,"unsigned.apk"), os.path.join(dex,"classes.dex")])
run([os.path.join(BT,"zipalign"), "-f","4", os.path.join(build,"unsigned.apk"),
     os.path.join(build,"aligned.apk")])

os.makedirs(KEYS, exist_ok=True)
if not os.path.exists(KS):
    pw = "".join(secrets.choice(string.ascii_letters+string.digits) for _ in range(24))
    open(KSPASS,"w").write(pw); os.chmod(KSPASS, 0o600)
    run([os.path.join(JDK,"keytool"),"-genkeypair","-keystore",KS,"-alias","brasilcraftsite",
         "-keyalg","RSA","-keysize","2048","-validity","10000",
         "-storepass",pw,"-keypass",pw,"-dname","CN=IIBERTOX, O=Gilberto, C=BR"])
pw = open(KSPASS).read().strip()
os.makedirs(os.path.dirname(OUT), exist_ok=True)
run([os.path.join(BT,"apksigner"),"sign","--ks",KS,"--ks-pass",f"pass:{pw}",
     "--key-pass",f"pass:{pw}","--out",OUT, os.path.join(build,"aligned.apk")])
run([os.path.join(BT,"apksigner"),"verify","--verbose","--print-certs",OUT])
run([os.path.join(BT,"aapt"),"dump","badging",OUT])
print("APK:", OUT, os.path.getsize(OUT), "bytes")
