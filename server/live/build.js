#!/usr/bin/env node
"use strict";
// Puts live/model.json into three.html between its MODEL markers. Usage: node live/build.js
const fs = require("fs"), path = require("path");
const html = path.join(__dirname, "..", "..", "three.html"), model = fs.readFileSync(path.join(__dirname, "model.json"), "utf8");
const src = fs.readFileSync(html, "utf8"), re = /\/\*MODEL\*\/[\s\S]*?\/\*END\*\//;
if (!re.test(src)) { console.error("markers not found in three.html"); process.exit(1); }
fs.writeFileSync(html, src.replace(re, () => "/*MODEL*/" + JSON.stringify(JSON.parse(model)) + "/*END*/")); console.log("three.html updated from model.json");
