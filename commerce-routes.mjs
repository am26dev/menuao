import multer from "multer";
import sharp from "sharp";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, statfsSync, unlinkSync } from "node:fs";
import path from "node:path";
import { canReadPaymentProof, currentProofRequest } from "./security.mjs";
import { configuredBaiTransfer } from "./bai-transfer.mjs";
export function installCommerceRoutes({
  app,
  db,
  auth,
  owner,
  staff,
  permit,
  fail,
  audit,
  dataDir,
  ownedSpace,
  safeImage,
  rate,
  sessionCurrent,
}) {
  const bankDetails = configuredBaiTransfer(process.env);
  if (process.env.BAI_TRANSFER_ENABLED === "true" && !bankDetails)
    console.error("BAI transfer disabled: incomplete or invalid runtime configuration.");
  const dir = path.join(dataDir, "receipts");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  db.exec(
    "CREATE TABLE IF NOT EXISTS payment_proofs(id TEXT PRIMARY KEY,user INTEGER NOT NULL,request_id TEXT NOT NULL,filename TEXT NOT NULL,type TEXT NOT NULL,bytes INTEGER NOT NULL,bank_kind TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',note TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL)",
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS payment_proofs_user_created ON payment_proofs(user,created_at DESC)",
  );
  const getRequest = db.prepare(
    "SELECT request_id FROM subscriptions WHERE user=?",
  );
  const countToday = db.prepare(
    "SELECT COUNT(*) AS n FROM payment_proofs WHERE user=? AND created_at>?",
  );
  const proofsToday = (id) => countToday.get(id, Date.now() - 86400000).n;
  app.get("/api/account/payment", auth, owner, (req, res) =>
    res.set("Cache-Control", "private, no-store").json({
      bank: bankDetails,
      proofs: db
        .prepare(
          "SELECT id,request_id,bank_kind,status,note,created_at FROM payment_proofs WHERE user=? ORDER BY created_at DESC LIMIT 50",
        )
        .all(req.user.id),
    }),
  );
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1, parts: 2 },
  });
  app.post(
    "/api/account/payment-proof",
    auth,
    owner,
    rate,
    upload.single("proof"),
    async (req, res) => {
      const sub = getRequest.get(req.user.id);
      if (!sub?.request_id)
        return fail(
          res,
          "Solicita primeiro o plano e período de assinatura.",
          409,
        );
      if (!req.file || !["same", "other"].includes(req.body.bankKind))
        return fail(res, "Anexa o comprovativo e indica o banco de origem.");
      if (proofsToday(req.user.id) >= 10)
        return fail(res, "Limite de 10 comprovativos por dia.", 429);
      let bytes = req.file.buffer,
        type,
        ext;
      if (
        req.file.mimetype === "application/pdf" &&
        bytes.subarray(0, 5).toString() === "%PDF-"
      ) {
        type = "application/pdf";
        ext = ".pdf";
      } else {
        if (bytes.length > 1048576)
          return fail(res, "Imagens: máximo 1 MB. PDF: máximo 5 MB.", 413);
        try {
          const img = sharp(bytes, {
            limitInputPixels: 16000000,
            animated: false,
            failOn: "warning",
          });
          const m = await img.metadata();
          if (!["jpeg", "png", "webp"].includes(m.format) || m.pages > 1)
            throw Error();
          bytes = await img
            .rotate()
            .resize({
              width: 2000,
              height: 2000,
              fit: "inside",
              withoutEnlargement: true,
            })
            .webp({ quality: 82 })
            .toBuffer();
          if (bytes.length > 1048576) throw Error();
          type = "image/webp";
          ext = ".webp";
        } catch {
          return fail(res, "Comprovativo inválido. Usa PDF, JPG, PNG ou WebP.");
        }
      }
      if (!sessionCurrent(req))
        return fail(res, "A sessão terminou. Entra novamente.", 401);
      // A imagem é processada assincronamente. Revalida o pedido e o limite
      // imediatamente antes da escrita síncrona na instância SQLite.
      const current = currentProofRequest(
        sub.request_id,
        getRequest.get(req.user.id)?.request_id,
        proofsToday(req.user.id),
      );
      if (current === "stale")
        return fail(res, "O pedido mudou. Volta a abrir a tua assinatura.", 409);
      if (current === "daily-limit")
        return fail(res, "Limite de 10 comprovativos por dia.", 429);
      if (
        db
          .prepare(
            "SELECT COALESCE(SUM(bytes),0) AS n FROM payment_proofs WHERE user=?",
          )
          .get(req.user.id).n +
          bytes.length >
        100 * 1024 * 1024
      )
        return fail(res, "Limite de 100 MB de comprovativos por conta.", 413);
      const id = randomBytes(16).toString("hex"),
        filename = id + ext;
      const disk = statfsSync(dir);
      if (disk.bavail * disk.bsize < bytes.length + 128 * 1024 * 1024)
        return fail(
          res,
          "O armazenamento está temporariamente indisponível. Contacta a Muds.",
          507,
        );
      const receiptPath = path.join(dir, filename);
      writeFileSync(receiptPath, bytes, { flag: "wx", mode: 0o600 });
      try {
        db.prepare(
          "INSERT INTO payment_proofs(id,user,request_id,filename,type,bytes,bank_kind,created_at) VALUES(?,?,?,?,?,?,?,?)",
        ).run(
          id,
          req.user.id,
          sub.request_id,
          filename,
          type,
          bytes.length,
          req.body.bankKind,
          Date.now(),
        );
      } catch (error) {
        try {
          unlinkSync(receiptPath);
        } catch (cleanupError) {
          console.error("Receipt cleanup failed:", cleanupError.code);
        }
        throw error;
      }
      audit(req, "payment.proof.received", id);
      res.json({ ok: true, id });
    },
  );
  app.get("/api/payment-proofs/:id", auth, (req, res) => {
    const p = db
      .prepare("SELECT * FROM payment_proofs WHERE id=?")
      .get(req.params.id);
    if (!p || !canReadPaymentProof(req.user, p.user))
      return fail(res, "Comprovativo não encontrado.", 404);
    res
      .set({
        "Content-Type": p.type,
        "Content-Disposition":
          'attachment; filename="comprovativo' +
          (p.type === "application/pdf" ? ".pdf" : ".webp") +
          '"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .sendFile(path.resolve(dir, p.filename));
  });
  app.get(
    "/api/admin/payment-proofs/:user",
    auth,
    staff,
    permit("subscriptions.manage"),
    (req, res) =>
      res.json({
        proofs: db
          .prepare(
            "SELECT id,request_id,bank_kind,status,note,created_at FROM payment_proofs WHERE user=? ORDER BY created_at DESC LIMIT 50",
          )
          .all(Number(req.params.user)),
      }),
  );
  app.put("/api/spaces/:id/branding", auth, owner, (req, res) => {
    const s = ownedSpace(req, req.params.id);
    if (!s) return fail(res, "Espaço não encontrado.", 404);
    const { logo, covers } = req.body;
    if (
      typeof logo !== "string" ||
      !safeImage(logo, req.user.id) ||
      !Array.isArray(covers) ||
      covers.length !== 4 ||
      new Set(covers).size !== 4 ||
      covers.some((x) => typeof x !== "string" || !safeImage(x, req.user.id))
    )
      return fail(
        res,
        "Adiciona um logotipo e quatro fotografias de capa diferentes.",
      );
    db.prepare("UPDATE spaces SET logo=?,covers=? WHERE id=?").run(
      logo,
      JSON.stringify(covers),
      s.id,
    );
    if (s.approval === "approved")
      for (const url of [logo, ...covers])
        db.prepare(
          "UPDATE media SET status='approved' WHERE url=? AND owner=? AND status='pending'",
        ).run(url, req.user.id);
    audit(req, "space.branding.updated", s.id);
    res.json({ ok: true });
  });
}
