import express from "express";
import path from "path";
import fs from "fs";
import os from "os";
import { exec } from "child_process";
import multer from "multer";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import cors from "cors";
// @ts-ignore
import ffmpegPath from "ffmpeg-static";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Enable CORS with explicit support for preflight OPTIONS requests
  app.use(cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }));
  app.options("*", cors());

  // Max out standard Express JSON limits
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // API Health check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", message: "Video Audio Limiter server is healthy." });
  });

  // Configure Multer storage to handle files in the operating system's temp folder.
  // This is highly isolated, secure, and avoids piling up server space.
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, os.tmpdir());
      },
      filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
        cb(null, file.fieldname + "-" + uniqueSuffix + path.extname(file.originalname));
      },
    }),
    limits: {
      fileSize: 1024 * 1024 * 1024, // 1GB Limit
    },
  });

  // Video and audio fusion endpoint
  app.post(
    "/api/export",
    upload.fields([
      { name: "video", maxCount: 1 },
      { name: "audio", maxCount: 1 },
    ]),
    (req, res) => {
      try {
        const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
        if (!files || !files.video || !files.audio) {
          return res.status(400).json({
            error: "Faltan archivos para procesar. Por favor sube un video y su audio procesado.",
          });
        }

        const videoFile = files.video[0];
        const audioFile = files.audio[0];

        const videoPath = videoFile.path;
        const audioPath = audioFile.path;

        const videoSize = fs.existsSync(videoPath) ? fs.statSync(videoPath).size : 0;
        const audioSize = fs.existsSync(audioPath) ? fs.statSync(audioPath).size : 0;
        console.log(`[Upload Info] Video file: "${videoFile.originalname}" (${videoSize} bytes), Audio file: "${audioFile.originalname}" (${audioSize} bytes)`);

        const uniqueId = Date.now() + "-" + Math.round(Math.random() * 1e9);
        const originalExt = path.extname(videoFile.originalname) || ".mp4";
        const outputPath = path.join(os.tmpdir(), `output-${uniqueId}${originalExt}`);

        // FFmpeg command to copy video stream and encode the WAV into high-fidelity AAC audio at 320kbps
        // -y: overwrite output
        // -c:v copy: do NOT re-encode video, maintaining 100% original resolution and quality
        // -c:a aac: encode raw WAV into AAC
        // -b:a 320k: maximum standard audio bitrate
        // We use -map 0:v -map 1:a to dynamically select the video track from input 0 and audio track from input 1.
        // We omit -shortest to prevent buggy truncation behaviors with copied video streams.
        const actualFFmpegPath = ffmpegPath || "ffmpeg";
        const ffmpegCommand = `"${actualFFmpegPath}" -y -i "${videoPath}" -i "${audioPath}" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 320k "${outputPath}"`;

        console.log(`[FFmpeg Muxing] Running command: ${ffmpegCommand}`);

        exec(ffmpegCommand, (error, stdout, stderr) => {
          const cleanFiles = () => {
            try {
              if (fs.existsSync(videoPath)) fs.unlinkSync(videoPath);
            } catch (e) {}
            try {
              if (fs.existsSync(audioPath)) fs.unlinkSync(audioPath);
            } catch (e) {}
            try {
              if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
            } catch (e) {}
          };

          if (error) {
            console.error("[FFmpeg Error]", error);
            console.error("[FFmpeg Stderr]", stderr);
            cleanFiles();
            return res.status(500).json({
              error: "Ocurrió un error al fusionar el audio con el video mediante FFmpeg.",
              details: stderr || error.message,
            });
          }

          const outputSize = fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0;
          console.log(`[FFmpeg Success] Video muxed successfully. Output size: ${outputSize} bytes.`);

          // Send file and clean up once finished
          res.download(outputPath, `limitado-${videoFile.originalname}`, (downloadError) => {
            if (downloadError) {
              console.error("[Download Error]", downloadError);
            }
            cleanFiles();
          });
        });
      } catch (err: any) {
        console.error("[Server Error]", err);
        res.status(500).json({
          error: "Error interno del servidor al procesar la exportación.",
          details: err?.message,
        });
      }
    }
  );

  // Serve static UI assets or delegate to Vite development server
  if (process.env.NODE_ENV !== "production") {
    console.log("Starting server in DEVELOPMENT mode with Vite middleware...");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Starting server in PRODUCTION mode...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Critical error starting server:", err);
});
