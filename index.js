const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const { GoogleGenAI } = require('@google/genai');
const pino = require('pino');
const express = require('express');

const app = express();
const port = process.env.PORT || 8000;

// Koyeb health check එක සඳහා
app.get('/', (req, res) => {
  res.status(200).send('A/L Tutor WhatsApp Bot is Running!');
});
app.listen(port, () => console.log(`Web server running on port ${port}`));

// Gemini client setup
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

async function getALAnswer(question) {
  const prompt = `
ඔයා ශ්‍රී ලංකාවේ උසස් පෙළ (GCE A/L) සිසුන්ට උදව් කරන පළපුරුදු ගුරුවරයෙක්.
පහත ප්‍රශ්නයට පැහැදිලිව, පියවරෙන් පියවර සහ සිංහලෙන් උත්තර දෙන්න.
අවශ්‍ය නම් සූත්‍ර (formulas), නිර්වචන, සහ කෙටි උදාහරණ දෙන්න.
ගණනය කිරීම් හෝ theory වල අවිනිශ්චිතතාවක් තිබේ නම් එය සඳහන් කර notes / past papers සමඟ සසඳා බලන්න.

ප්‍රශ්නය: ${question}
`;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
  });

  return response.text || 'කණගාටුයි, මට මේ ප්‍රශ්නයට උත්තරයක් සකස් කරගන්න බැරි වුණා.';
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info');

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
  });

  if (!sock.authState.creds.registered) {
    const phoneNumber = process.env.PHONE_NUMBER; // උදා: 94771234567
    if (phoneNumber) {
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(phoneNumber);
          console.log('====================================');
          console.log('WHATSAPP PAIRING CODE:', code);
          console.log('====================================');
        } catch (err) {
          console.error('Pairing code error:', err);
        }
      }, 3000);
    } else {
      console.log('PHONE_NUMBER environment variable එක දාලා නැහැ!');
    }
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) startBot();
    } else if (connection === 'open') {
      console.log('WhatsApp A/L Bot Connected!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg?.message || msg.key.fromMe) return;

    const text =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      '';
    const sender = msg.key.remoteJid;
    const trimmed = text.trim();

    if (trimmed === '.help' || trimmed === '.menu') {
      await sock.sendMessage(sender, {
        text:
          '*A/L Study Bot Commands*\n\n' +
          '• `.al <ප්‍රශ්නය>` — ඕනෑම A/L විෂයයක ප්‍රශ්නයකට සිංහලෙන් උත්තර\n' +
          '• `.help` — උපදෙස් ලැබීමට',
      });
      return;
    }

    if (trimmed.toLowerCase().startsWith('.al ')) {
      const question = trimmed.slice(4).trim();
      if (!question) {
        await sock.sendMessage(sender, {
          text: 'කරුණාකර `.al` පසුව ඔයාගේ ප්‍රශ්නය ලියන්න. (උදා: `.al Ohm නියමය කුමක්ද?`)',
        });
        return;
      }

      await sock.sendMessage(sender, {
        text: 'ප්‍රශ්නය විශ්ලේෂණය කරමින් පවතී, කරුණාකර රැඳී සිටින්න...',
      });

      try {
        const answer = await getALAnswer(question);
        await sock.sendMessage(sender, { text: answer });
      } catch (error) {
        console.error('Gemini error:', error);
        await sock.sendMessage(sender, {
          text: 'උත්තරය ලබාගැනීමේදී දෝෂයක් ඇති වුණා. කරුණාකර ටික වේලාවකින් නැවත උත්සාහ කරන්න.',
        });
      }
    }
  });
}

startBot();
