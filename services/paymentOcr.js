const { createWorker } = require('tesseract.js');

let workerPromise;

async function getWorker() {
  if (!workerPromise) {
    workerPromise = createWorker('ind+eng').catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

function extractAmounts(text) {
  const lines = String(text || '').split(/\r?\n/);
  const candidates = lines.flatMap((line) => line.match(/(?:\d[\d\s.,]{2,}\d|\d{4,})/g) || []);
  const likelyAmountCandidates = lines
    .filter((line) => /\b(rp|idr|total|jumlah|nominal|amount)\b/i.test(line))
    .flatMap((line) => line.match(/(?:\d[\d\s.,]{2,}\d|\d{4,})/g) || []);
  return [...new Set(candidates.map((candidate) => {
    const digits = candidate.replace(/\D/g, '');
    return digits ? Number(digits) : null;
  }).filter((amount) => Number.isSafeInteger(amount) && amount > 0))].sort((first, second) => {
    const priorityValues = new Set(likelyAmountCandidates.map((candidate) => Number(candidate.replace(/\D/g, ''))));
    return Number(priorityValues.has(second)) - Number(priorityValues.has(first));
  });
}

function evaluateReceiptText(rawText, expectedAmount) {
  const text = String(rawText || '').trim();
  const normalizedText = text.toLowerCase();
  const isStatusSuccess = /\b(berhasil|sukses|success|selesai|completed)\b/i.test(normalizedText);
  const amounts = extractAmounts(text);
  const detectedAmount = amounts.find((amount) => amount === Number(expectedAmount)) ?? amounts[0] ?? null;

  if (text.length < 4 || !isStatusSuccess) {
    return {
      detectedAmount,
      isStatusSuccess,
      rawText: text,
      systemValidationStatus: 'UNREADABLE'
    };
  }

  if (amounts.length === 0) {
    return {
      detectedAmount: null,
      isStatusSuccess,
      rawText: text,
      systemValidationStatus: 'MISMATCH_AMOUNT'
    };
  }

  return {
    detectedAmount,
    isStatusSuccess,
    rawText: text,
    systemValidationStatus: amounts.includes(Number(expectedAmount)) ? 'MATCHED' : 'MISMATCH_AMOUNT'
  };
}

async function inspectReceipt(filePath, expectedAmount) {
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(filePath);
    return evaluateReceiptText(data.text, expectedAmount);
  } catch (error) {
    console.error('Pemeriksaan OCR bukti pembayaran gagal:', error);
    const ocrError = new Error('Pemeriksaan OCR gagal. Coba unggah gambar yang lebih jelas.');
    ocrError.statusCode = 503;
    throw ocrError;
  }
}

// Memanaskan worker OCR saat server start agar unggahan pertama tidak
// terkena timeout akibat proses inisialisasi/download data bahasa.
async function warmUp() {
  try {
    await getWorker();
    console.log('OCR worker siap');
  } catch (error) {
    console.error('Gagal menyiapkan OCR worker:', error.message);
  }
}

module.exports = { evaluateReceiptText, extractAmounts, inspectReceipt, warmUp };
