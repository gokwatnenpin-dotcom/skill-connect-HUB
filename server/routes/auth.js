import express from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { normalizeEmail, validateEmail, validateSignup } from '../validators/auth.js';
import { getSupabaseUser } from '../services/supabase.js';
import { sendOtpEmail } from '../services/email.js';

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many login or signup attempts. Try again later.' } });

function createOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export default function authRoutes({ pool, hashPassword, validPassword, newToken, publicUser, databaseMessage, mailer }) {
  const issueOtp = async (user) => {
    const otp = createOtp();
    const otpExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await pool.query('UPDATE users SET otp_code = $1, otp_expires_at = $2 WHERE id = $3', [otp, otpExpiresAt, user.id]);
    await sendOtpEmail(mailer, { to: user.email, name: user.name, otp });
    return otp;
  };

  router.post('/signup', authLimiter, async (req, res) => {
    const { name, email, password, role = 'customer' } = req.body;
    if (req.body.acceptedTerms !== true) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'You must accept the Terms and Conditions to register.' });
    const validationError = validateSignup({ name, email, password, role });
    if (validationError) return res.status(400).json({ code: 'VALIDATION_ERROR', message: validationError });
    if (!mailer) return res.status(503).json({ message: 'Email verification is not configured. Add BREVO_API_KEY and BREVO_SENDER_EMAIL to the backend environment.' });
    try {
      const { salt, hash } = hashPassword(password);
      const otp = createOtp();
      const otpExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const result = await pool.query(
        `INSERT INTO users (
          name, email, password_hash, password_salt, role, email_verified, phone_verified,
          accepted_terms, accepted_terms_at, accepted_terms_version, otp_code, otp_expires_at
        ) VALUES ($1, $2, $3, $4, $5, FALSE, TRUE, TRUE, NOW(), $6, $7, $8)
        RETURNING *`,
        [name.trim(), normalizeEmail(email), hash, salt, role, '2026-11-24', otp, otpExpiresAt],
      );
      const user = result.rows[0];
      try {
        await sendOtpEmail(mailer, { to: user.email, name: user.name, otp });
      } catch (error) {
        console.error(`OTP email delivery failed for user ${user.id}: ${error.message}`);
        return res.status(502).json({ message: 'Your account was created, but the verification email could not be sent. Check the email address or request another verification email.' });
      }
      res.status(201).json({
        verificationRequired: true,
        otpRequired: true,
        email: user.email,
        message: 'Check your email for a 6-digit OTP. It expires in 24 hours.',
      });
    } catch (error) {
      res.status(error.code === '23505' ? 409 : 500).json({ message: error.code === '23505' ? 'That email is already registered.' : databaseMessage(error) });
    }
  });

  router.post('/verify-otp', authLimiter, async (req, res) => {
    const otp = String(req.body.otp || req.body.token || '').trim();
    const email = normalizeEmail(req.body.email || '');
    if (!/^\d{6}$/.test(otp)) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Enter the 6-digit OTP from your email.' });
    try {
      const userResult = email
        ? await pool.query('SELECT * FROM users WHERE email = $1 AND otp_code = $2 LIMIT 1', [email, otp])
        : await pool.query('SELECT * FROM users WHERE otp_code = $1 LIMIT 1', [otp]);
      const user = userResult.rows[0];
      if (!user) return res.status(400).json({ message: 'Invalid or expired OTP.' });
      if (!user.otp_expires_at || new Date(user.otp_expires_at) < new Date()) {
        return res.status(400).json({ message: 'OTP has expired. Request a new code.' });
      }
      const verified = (await pool.query(
        'UPDATE users SET email_verified = TRUE, otp_code = NULL, otp_expires_at = NULL WHERE id = $1 RETURNING *',
        [user.id],
      )).rows[0];
      const session = newToken();
      await pool.query("INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '90 days')", [verified.id, session]);
      res.json({ token: session, user: publicUser(verified), emailVerified: true });
    } catch (error) {
      res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.post('/resend-verification', authLimiter, async (req, res) => {
    const email = normalizeEmail(req.body.email || '');
    const validationError = validateEmail(email);
    if (validationError) return res.status(400).json({ code: 'VALIDATION_ERROR', message: validationError });
    try {
      const user = (await pool.query(
        "SELECT id, name, email, email_verified FROM users WHERE email = $1 AND role IN ('customer', 'artisan')",
        [email],
      )).rows[0];
      if (user && !user.email_verified && mailer) {
        try {
          await issueOtp(user);
        } catch (error) {
          console.error(`Verification OTP resend failed for user ${user.id}: ${error.message}`);
        }
      }
      res.json({ message: 'If that account needs verification, a new OTP has been sent.' });
    } catch (error) {
      res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.get('/verify-email', async (req, res) => {
    const token = String(req.query.token || '');
    if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).send(verificationResultPage(false));
    try {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const result = await pool.query('UPDATE users SET email_verified = TRUE FROM email_verification_tokens t WHERE users.id = t.user_id AND t.token_hash = $1 AND t.expires_at > NOW() RETURNING users.id', [tokenHash]);
      if (!result.rows[0]) return res.status(400).send(verificationResultPage(false));
      await pool.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [result.rows[0].id]);
      res.send(verificationResultPage(true));
    } catch {
      res.status(500).send(verificationResultPage(false));
    }
  });

  router.post('/login', authLimiter, async (req, res) => {
    const emailError = validateEmail(req.body.email);
    if (emailError || !req.body.password) return res.status(400).json({ code: 'VALIDATION_ERROR', message: emailError || 'Enter your password.' });
    try {
      const result = await pool.query('SELECT * FROM users WHERE email = LOWER($1)', [req.body.email || '']);
      const user = result.rows[0];
      if (!user || !validPassword(req.body.password || '', user.password_salt, user.password_hash)) {
        return res.status(401).json({ message: 'Email or password is incorrect.' });
      }
      if (!user.email_verified) {
        return res.status(403).json({
          message: 'Verify your email with the OTP we sent before logging in, or request a new code.',
          code: 'EMAIL_NOT_VERIFIED',
        });
      }
      if (user.suspended) return suspendedResponse(res, user);
      const session = newToken();
      await pool.query("INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '90 days')", [user.id, session]);
      res.json({ token: session, user: publicUser(user) });
    } catch (error) {
      res.status(500).json({ message: databaseMessage(error) });
    }
  });

  router.post('/supabase', authLimiter, async (req, res) => {
    try {
      const { accessToken, role } = req.body;
      if (!accessToken) return res.status(400).json({ message: 'Supabase session is required.' });
      if (role !== undefined && !['customer', 'artisan'].includes(role)) {
        return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Choose a valid account type.' });
      }
      if (role !== undefined && req.body.acceptedTerms !== true) {
        return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'You must accept the Terms and Conditions to register.' });
      }

      const identity = await getSupabaseUser(accessToken);
      if (!identity?.id || !identity.email) return res.status(401).json({ message: 'Supabase sign-in could not be verified.' });

      let result = await pool.query('SELECT * FROM users WHERE google_sub = $1 OR email = LOWER($2) LIMIT 1', [identity.id, identity.email]);
      let user = result.rows[0];

      if (!user && !role) {
        return res.json({
          setupRequired: true,
          identity: {
            email: identity.email,
            name: identity.user_metadata?.full_name || identity.email.split('@')[0],
          },
        });
      }

      if (!user) {
        const { salt, hash } = hashPassword(newToken());
        user = (await pool.query(
          `INSERT INTO users (
            name, email, password_hash, password_salt, role, google_sub,
            email_verified, phone_verified, accepted_terms, accepted_terms_at, accepted_terms_version
          ) VALUES ($1, LOWER($2), $3, $4, $5, $6, TRUE, TRUE, TRUE, NOW(), $7)
          RETURNING *`,
          [
            identity.user_metadata?.full_name || identity.email.split('@')[0],
            identity.email,
            hash,
            salt,
            role,
            identity.id,
            '2026-11-24',
          ],
        )).rows[0];
      } else if (!user.google_sub) {
        user = (await pool.query(
          'UPDATE users SET google_sub = $1, email_verified = TRUE WHERE id = $2 RETURNING *',
          [identity.id, user.id],
        )).rows[0];
      }

      if (user.suspended) return suspendedResponse(res, user);

      const session = newToken();
      await pool.query("INSERT INTO sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '90 days')", [user.id, session]);
      res.json({ token: session, user: publicUser(user) });
    } catch {
      res.status(401).json({ message: 'Google sign-in could not be verified.' });
    }
  });

  router.post('/complaints', authLimiter, async (req, res) => {
    try {
      const { orderId, type, description } = req.body;
      if (!orderId || !description || !['customer', 'artisan'].includes(type)) {
        return res.status(400).json({ message: 'Invalid complaint data.' });
      }

      const authHeader = req.headers.authorization || '';
      let userId = null;
      if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7);
        const userResult = await pool.query(
          'SELECT id, email, name, role FROM users WHERE id IN (SELECT user_id FROM sessions WHERE token = $1 AND expires_at > NOW())',
          [token],
        );
        if (userResult.rows.length > 0) userId = userResult.rows[0].id;
      }

      const adminEmail = process.env.ADMIN_EMAIL || 'admin@skillconnect-labs.com';
      if (!mailer) return res.status(503).json({ message: 'Email not configured. Add BREVO_API_KEY and BREVO_SENDER_EMAIL.' });

      const complaintDetails = `
Complaint Submission
====================
Type: ${type === 'customer' ? 'Customer Complaint' : 'Artisan Complaint'}
Order ID: ${orderId}
Submitted by User ID: ${userId || 'unknown'}
Description: ${description}
Submitted at: ${new Date().toISOString()}

Please review this complaint and take appropriate action.
      `;

      await mailer.sendMail({
        to: adminEmail,
        subject: `SkillConnect-LABS Complaint - ${type === 'customer' ? 'Customer' : 'Artisan'} - Order ${orderId}`,
        text: complaintDetails,
      });

      res.json({ message: 'Complaint submitted successfully. An administrator will review it.' });
    } catch (error) {
      console.error('Complaint submission error:', error);
      res.status(500).json({ message: 'Failed to submit complaint. Please try again.' });
    }
  });

  return router;
}

function suspendedResponse(res, user) {
  const reason = user.suspension_reason ? ` Reason: ${user.suspension_reason}` : '';
  return res.status(403).json({
    code: 'ACCOUNT_SUSPENDED',
    message: `This account is suspended.${reason} Contact support if you believe this is a mistake.`,
    suspensionReason: user.suspension_reason || null,
  });
}

function verificationResultPage(success) {
  const heading = success ? 'Email verified' : 'Verification link invalid or expired';
  const message = success
    ? 'Your email is verified. You can now sign in to SkillConnect-LABS.'
    : 'This verification link is invalid or has expired. Request a fresh link from the sign-in page.';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} · SkillConnect-LABS</title><body style="margin:0;background:#F7F4EE;color:#1E2421;font:16px Inter,Arial,sans-serif"><main style="max-width:520px;margin:12vh auto;padding:32px;background:white;border:1px solid #E4DFD3;border-radius:12px"><h1 style="color:#1F5C46">${heading}</h1><p>${message}</p><a style="display:inline-block;margin-top:12px;padding:12px 18px;border-radius:8px;background:#1F5C46;color:white;text-decoration:none" href="${process.env.CLIENT_URL || 'http://localhost:5173'}">Return to SkillConnect-LABS</a></main></body></html>`;
}
