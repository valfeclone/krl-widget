load("../ios-scriptable/src/krl-core.js");
function J(p){return JSON.parse(readFile(p));}
print("\nDirection match using the real route hop, live data, " + hhmm(nowMinutes()) + ":\n");
[["THB","BOO"],["DP","JAKK"],["THB","TPK"],["BKS","AK"]].forEach(function(p){
  var groups = allGroups(J("live/tt-"+p[0]+".json").data);
  var fare = J("live/fare-"+p[0]+"-"+p[1]+".json").data;
  var hop = fare.legs[0].stops[1].name;
  var m = matchDirection(groups, hop, fare.to.name);
  print("  " + p[0] + " -> " + p[1] + "  (hop: " + hop + ")");
  print("     " + (m ? "MATCHED  " + m.label.join(" · ") + (m.platform ? "  [Jalur "+m.platform+"]" : "")
                     : "NO MATCH"));
  if (m) {
    var nx = nextFrom(m.deps, nowMinutes(), 2, 120);
    nx.forEach(function(d){ print("       " + hhmm(d.min) + "  ke " + d.boundFor + "  (" + (d.min-nowMinutes()) + "m)"); });
  }
  print("");
});
