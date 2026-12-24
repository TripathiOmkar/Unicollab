"use strict";

const path = require("node:path");

process.chdir(path.join(__dirname, "..", "server"));
require(path.join(process.cwd(), "src", "server.js"));
