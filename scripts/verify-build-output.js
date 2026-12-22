const fs = require("fs");
const path = require("path");

const distDir = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, "..", "dist");
const entryPoint = path.join(distDir, "index.js");

if (!fs.existsSync(entryPoint) || fs.statSync(entryPoint).size === 0) {
  throw new Error("Build failed: dist/index.js is missing or empty.");
}

const emptyJavaScriptFiles = [];

function findEmptyJavaScriptFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      findEmptyJavaScriptFiles(filePath);
    } else if (entry.name.endsWith(".js") && fs.statSync(filePath).size === 0) {
      emptyJavaScriptFiles.push(path.relative(distDir, filePath));
    }
  }
}

findEmptyJavaScriptFiles(distDir);

if (emptyJavaScriptFiles.length > 0) {
  throw new Error(
    `Build failed: empty JavaScript output: ${emptyJavaScriptFiles.join(", ")}`,
  );
}

console.log("Build output verified: dist/index.js is ready.");
