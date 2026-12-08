import app from "./app.js";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
app.use(express.static(path.join(root, "dist")));
app.get("/{*path}", (req, res) =>
  res.sendFile(path.join(root, "dist/index.html")),
);
app.listen(Number(process.env.PORT || 8080), "127.0.0.1", () =>
  console.log(
    `KRUXUS API listening on http://localhost:${process.env.PORT || 8080}`,
  ),
);
