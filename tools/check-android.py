#!/usr/bin/env python3
"""Static checks for the Android widget that do not need a compiler:
XML well-formedness, and that every resource the Kotlin refers to exists."""
import glob, re, sys, xml.dom.minidom

ROOT = "android/app/src/main"
ok = True

print("=== XML well-formedness ===")
for f in sorted(glob.glob(f"{ROOT}/res/**/*.xml", recursive=True) + [f"{ROOT}/AndroidManifest.xml"]):
    try:
        xml.dom.minidom.parse(f)
        print(f"  ok   {f}")
    except Exception as e:
        ok = False
        print(f"  FAIL {f}: {e}")

layout = open(f"{ROOT}/res/layout/widget_krl.xml").read()
config = open(f"{ROOT}/res/layout/activity_config.xml").read()
declared = set(re.findall(r'android:id="@\+id/([A-Za-z0-9_]+)"', layout))
config_ids = set(re.findall(r'android:id="@\+id/([A-Za-z0-9_]+)"', config))

print(f"\n=== runtime getIdentifier() lookups ===")
wanted = []
for d in range(5):   # 3 directions in single mode, 5 stations in multi mode
    wanted += [f"d{d}", f"d{d}_head", f"d{d}_plat", f"d{d}_bar", f"d{d}_note"]
    for r in range(3):
        wanted += [f"d{d}_r{r}", f"d{d}_r{r}_dest", f"d{d}_r{r}_time", f"d{d}_r{r}_cd"]
missing = [w for w in wanted if w not in declared]
print(f"  requested={len(wanted)} missing={missing or 'none'}")
ok = ok and not missing

kt = "".join(open(f).read() for f in glob.glob("android/app/src/main/java/id/krl/widget/*.kt"))
# android.R.* is the framework's, not ours
own = re.sub(r"android\.R\.[a-z]+\.[A-Za-z0-9_]+", "", kt)

print("\n=== R.* references ===")
pools = {
    "id": declared | config_ids,
    "layout": {f.split("/")[-1][:-4] for f in glob.glob(f"{ROOT}/res/layout/*.xml")},
    "color": set(re.findall(r'<color name="([^"]+)"', open(f"{ROOT}/res/values/colors.xml").read())),
    "string": set(re.findall(r'<string name="([^"]+)"', open(f"{ROOT}/res/values/strings.xml").read())),
}
for kind, pool in pools.items():
    refs = set(re.findall(r"R\.%s\.([A-Za-z0-9_]+)" % kind, own))
    miss = sorted(refs - pool)
    print(f"  R.{kind:7} referenced={len(refs):3} missing={miss or 'none'}")
    ok = ok and not miss

print("\n=== RemoteViews-safe view types ===")
# RemoteViews inflates only @RemoteView-annotated classes.
ALLOWED = {"LinearLayout", "RelativeLayout", "FrameLayout", "GridLayout", "TextView",
           "ImageView", "Button", "ImageButton", "ProgressBar", "Chronometer",
           "AnalogClock", "ViewFlipper", "ListView", "GridView", "StackView"}
used = set(re.findall(r"<([A-Z][A-Za-z]*)", layout))
bad = sorted(used - ALLOWED)
print(f"  used={sorted(used)}")
print(f"  disallowed={bad or 'none'}")
ok = ok and not bad

print("\n" + ("ALL CHECKS PASSED" if ok else "PROBLEMS FOUND"))
sys.exit(0 if ok else 1)
