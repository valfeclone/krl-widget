// Smallest possible loader: three lines, pure ASCII, nothing to mis-copy.
// No offline cache -- use KRL-loader.js once this one is confirmed working.
const U = "https://raw.githubusercontent.com/valfeclone/krl-widget/main/ios-scriptable/KRL.js";
const R = new Request(U); R.timeoutInterval = 20;
await new Function("return (async () => {" + (await R.loadString()) + "\n})()")();
