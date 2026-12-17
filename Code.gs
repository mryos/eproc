/**
 * ============================================================================
 * BACKEND API: PORTAL REGISTRASI VENDOR MANDIRI (E-PROCUREMENT PRAKUALIFIKASI)
 * Entitas    : PT Etos Kreatif Indonesia
 * Platform   : Google Apps Script (Web App)
 * Integrasi  : Google Drive (.ZIP) + Google Sheets + MailApp
 * ============================================================================
 */

const CONFIG = {
  // Ganti dengan API_KEY rahasia Anda (harus sama dengan yang ada di index.html)
  API_KEY: 'GANTI_DENGAN_API_KEY_RAHASIA_ANDA_2026',

  // Ganti dengan ID Folder Induk di Google Drive tempat folder vendor akan dibuat
  // Contoh URL folder: https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz
  // Maka PARENT_FOLDER_ID adalah: 1AbCdEfGhIjKlMnOpQrStUvWxYz
  PARENT_FOLDER_ID: 'GANTI_DENGAN_FOLDER_ID_GOOGLE_DRIVE',

  // Ganti dengan ID Google Spreadsheet (opsional jika script terikat / container-bound)
  // Jika script dibuat via Extensions > Apps Script di dalam Google Sheets, biarkan kosong ''
  SPREADSHEET_ID: '',

  // Nama tab/sheet pada Google Sheets
  SHEET_NAME: 'Vendors',

  // Nama instansi/perusahaan untuk email konfirmasi
  COMPANY_NAME: 'Tim Pengadaan PT Etos Kreatif Indonesia',

  // Zona waktu untuk penamaan folder dan timestamp
  TIMEZONE: 'Asia/Jakarta',

  // Batas ukuran file maksimal (25 MB dalam bytes)
  MAX_FILE_SIZE_BYTES: 25 * 1024 * 1024,

  // Anti-Spam: durasi minimum pengisian form (ms) & jeda kirim ulang per email (detik)
  MIN_SUBMIT_MS: 3000,
  RATE_LIMIT_SECONDS: 60,

  // Opsional: isi Secret Key Cloudflare Turnstile jika ingin verifikasi CAPTCHA Turnstile aktif.
  // Biarkan kosong '' untuk mengandalkan Honeypot + Timing Guard + Rate Limit saja.
  TURNSTILE_SECRET_KEY: ''
};

const SHEET_HEADERS = [
  'ID Registrasi',
  'Tanggal Daftar',
  'Jenis Vendor',
  'Nama Perusahaan / Vendor',
  'Kategori Bidang Usaha',
  'Nama PIC',
  'Email Aktif',
  'Nomor WhatsApp',
  'Alamat Lengkap',
  'Nama File ZIP',
  'Ukuran File (MB)',
  'Link Folder Google Drive',
  'Status'
];

/**
 * Endpoint GET sederhana untuk mengecek status API (health check).
 */
function doGet() {
  return createJsonResponse({
    status: 'success',
    message: 'PT Etos Kreatif Indonesia e-Procurement Vendor Registration API is active.'
  });
}

/**
 * Endpoint POST utama untuk menerima pendaftaran vendor dari frontend Vercel.
 * Frontend mengirim payload JSON dengan Content-Type: text/plain;charset=utf-8
 * untuk menghindari preflight CORS OPTIONS pada Google Apps Script.
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return createJsonResponse({
        status: 'error',
        message: 'Payload request kosong atau tidak valid.'
      });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return createJsonResponse({
        status: 'error',
        message: 'Format JSON tidak valid.'
      });
    }

    // 1. Validasi API_KEY sederhana
    if (!payload.apiKey || payload.apiKey !== CONFIG.API_KEY) {
      return createJsonResponse({
        status: 'error',
        message: 'Akses ditolak: API Key tidak valid.'
      });
    }

    // 1b. Anti-Spam: Honeypot & Timing Guard
    if (payload.hpField && String(payload.hpField).trim() !== '') {
      return createJsonResponse({
        status: 'error',
        message: 'Permintaan ditolak oleh filter anti-spam.'
      });
    }

    if (typeof payload.elapsedMs === 'number' && payload.elapsedMs < CONFIG.MIN_SUBMIT_MS) {
      return createJsonResponse({
        status: 'error',
        message: 'Pengiriman terlalu cepat. Mohon ulangi beberapa detik lagi.'
      });
    }

    // 1c. Opsional: Verifikasi Cloudflare Turnstile jika TURNSTILE_SECRET_KEY diisi
    if (CONFIG.TURNSTILE_SECRET_KEY) {
      if (!verifyTurnstileToken_(payload.turnstileToken)) {
        return createJsonResponse({
          status: 'error',
          message: 'Verifikasi keamanan (Turnstile) gagal atau kedaluwarsa. Silakan muat ulang verifikasi.'
        });
      }
    }

    // 2. Validasi kelengkapan field wajib
    const requiredFields = [
      { key: 'jenisVendor', label: 'Jenis Vendor' },
      { key: 'namaPerusahaan', label: 'Nama Perusahaan / Vendor' },
      { key: 'kategoriUsaha', label: 'Kategori Bidang Usaha' },
      { key: 'namaPic', label: 'Nama PIC' },
      { key: 'email', label: 'Email Aktif' },
      { key: 'whatsapp', label: 'Nomor WhatsApp' },
      { key: 'alamat', label: 'Alamat Lengkap' },
      { key: 'fileName', label: 'Nama File ZIP' },
      { key: 'fileData', label: 'File Dokumen ZIP' }
    ];

    for (let i = 0; i < requiredFields.length; i++) {
      const field = requiredFields[i];
      if (!payload[field.key] || String(payload[field.key]).trim() === '') {
        return createJsonResponse({
          status: 'error',
          message: 'Field "' + field.label + '" wajib diisi.'
        });
      }
    }

    const jenisVendor = sanitizeText_(payload.jenisVendor);
    const namaPerusahaan = sanitizeText_(payload.namaPerusahaan);
    const kategoriUsaha = sanitizeText_(payload.kategoriUsaha);
    const namaPic = sanitizeText_(payload.namaPic);
    const email = String(payload.email).trim();
    const whatsapp = sanitizeText_(payload.whatsapp);
    const alamat = sanitizeText_(payload.alamat);
    const originalFileName = sanitizeFileName_(payload.fileName);

    // Validasi format email sederhana
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return createJsonResponse({
        status: 'error',
        message: 'Format email aktif tidak valid.'
      });
    }

    // Validasi ekstensi file ZIP
    if (!originalFileName.toLowerCase().endsWith('.zip')) {
      return createJsonResponse({
        status: 'error',
        message: 'Format file tidak didukung. Wajib mengunggah arsip berformat .zip'
      });
    }

    // 3. Decode Base64 ZIP dan validasi ukuran & signature ZIP ("PK")
    const base64Clean = String(payload.fileData).replace(/^data:[^;]+;base64,/, '');
    const fileBytes = Utilities.base64Decode(base64Clean);

    if (fileBytes.length > CONFIG.MAX_FILE_SIZE_BYTES) {
      return createJsonResponse({
        status: 'error',
        message: 'Ukuran file melebihi batas maksimal 25 MB.'
      });
    }

    if (!isValidZipSignature_(fileBytes)) {
      return createJsonResponse({
        status: 'error',
        message: 'File yang diunggah bukan arsip .ZIP yang valid.'
      });
    }

    // 3b. Rate-limit ringan per email (mencegah spam berulang dalam 60 detik)
    const cache = CacheService.getScriptCache();
    const rateKey = 'reg_cd_' + Utilities.base64EncodeWebSafe(email.toLowerCase()).slice(0, 40);
    if (cache.get(rateKey)) {
      return createJsonResponse({
        status: 'error',
        message: 'Pendaftaran untuk email ini baru saja dikirim. Mohon tunggu 1 menit sebelum mengirim ulang.'
      });
    }
    cache.put(rateKey, '1', CONFIG.RATE_LIMIT_SECONDS);

    const fileSizeMB = (fileBytes.length / (1024 * 1024)).toFixed(2);
    const now = new Date();
    const datePrefix = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const timestampWib = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss') + ' WIB';
    const regId = 'REG-' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyyMMdd') + '-' +
      Math.floor(1000 + Math.random() * 9000);

    // 4. Auto-sort ke sub-folder kategori usaha, lalu buat folder vendor: YYYY-MM-DD - Nama Perusahaan
    const parentFolder = DriveApp.getFolderById(CONFIG.PARENT_FOLDER_ID);
    const categoryFolder = getOrCreateCategoryFolder_(parentFolder, kategoriUsaha);
    const folderName = datePrefix + ' - ' + sanitizeFileName_(namaPerusahaan);
    const vendorFolder = categoryFolder.createFolder(folderName);

    // 5. Simpan file ZIP ke dalam folder baru tersebut
    // Google Drive mendukung preview isi file .zip secara langsung tanpa perlu ekstrak manual
    const zipBlob = Utilities.newBlob(fileBytes, 'application/zip', originalFileName);
    const savedFile = vendorFolder.createFile(zipBlob);
    const folderUrl = vendorFolder.getUrl();

    // 6. Catat data ke Google Sheets tab "Vendors"
    const sheet = getOrCreateVendorsSheet_();
    const statusAwal = 'Menunggu Verifikasi';

    const rowData = [
      regId,
      timestampWib,
      preventFormulaInjection_(jenisVendor),
      preventFormulaInjection_(namaPerusahaan),
      preventFormulaInjection_(kategoriUsaha),
      preventFormulaInjection_(namaPic),
      preventFormulaInjection_(email),
      "'" + whatsapp,
      preventFormulaInjection_(alamat),
      originalFileName,
      fileSizeMB,
      folderUrl,
      statusAwal
    ];

    sheet.appendRow(rowData);

    // 7. Kirim email konfirmasi otomatis ke vendor
    let emailStatus = 'sent';
    try {
      sendConfirmationEmail_({
        to: email,
        regId: regId,
        timestamp: timestampWib,
        jenisVendor: jenisVendor,
        namaPerusahaan: namaPerusahaan,
        kategoriUsaha: kategoriUsaha,
        namaPic: namaPic,
        fileName: originalFileName,
        fileSizeMB: fileSizeMB,
        status: statusAwal
      });
    } catch (mailErr) {
      emailStatus = 'failed: ' + mailErr.message;
      Logger.log('Gagal mengirim email konfirmasi ke ' + email + ': ' + mailErr.message);
    }

    return createJsonResponse({
      status: 'success',
      message: 'Pendaftaran vendor berhasil dikirim dan dokumen ZIP telah tersimpan di Google Drive.',
      data: {
        regId: regId,
        timestamp: timestampWib,
        jenisVendor: jenisVendor,
        namaPerusahaan: namaPerusahaan,
        categoryFolderName: categoryFolder.getName(),
        folderName: folderName,
        folderUrl: folderUrl,
        fileUrl: savedFile.getUrl(),
        vendorStatus: statusAwal,
        emailStatus: emailStatus
      }
    });
  } catch (err) {
    Logger.log('Error doPost: ' + err.stack);
    return createJsonResponse({
      status: 'error',
      message: 'Terjadi kesalahan pada server: ' + err.message
    });
  }
}

/**
 * Mengambil tab "Vendors" atau membuatnya otomatis beserta header jika belum ada.
 */
function getOrCreateVendorsSheet_() {
  const ss = CONFIG.SPREADSHEET_ID
    ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();

  if (!ss) {
    throw new Error('Spreadsheet tidak ditemukan. Pastikan script terikat ke Sheets atau isi SPREADSHEET_ID.');
  }

  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SHEET_HEADERS);
    const headerRange = sheet.getRange(1, 1, 1, SHEET_HEADERS.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#0f2940');
    headerRange.setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

/**
 * Mengirim email konfirmasi otomatis ke vendor.
 */
function sendConfirmationEmail_(info) {
  const subject = '[e-Procurement PT Etos Kreatif Indonesia] Konfirmasi Pendaftaran Vendor - ' + info.regId;

  const htmlBody = [
    '<div style="font-family: Arial, Helvetica, sans-serif; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">',
    '  <div style="background-color: #0f2940; padding: 24px; color: #ffffff; border-bottom: 4px solid #359ed9;">',
    '    <h2 style="margin: 0; font-size: 20px;">Portal Registrasi Vendor Mandiri</h2>',
    '    <p style="margin: 6px 0 0; font-size: 13px; color: #bae6fd;">PT Etos Kreatif Indonesia &mdash; Tahap Prakualifikasi</p>',
    '  </div>',
    '  <div style="padding: 24px; color: #1e293b; line-height: 1.6;">',
    '    <p>Yth. Bapak/Ibu <strong>' + escapeHtml_(info.namaPic) + '</strong>,</p>',
    '    <p>Terima kasih telah melakukan registrasi vendor secara mandiri. Pendaftaran dan arsip dokumen legalitas (.ZIP) Anda telah kami terima dengan rincian sebagai berikut:</p>',
    '    <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b; width: 40%;">ID Registrasi</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;"><strong>' + escapeHtml_(info.regId) + '</strong></td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Jenis Vendor</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.jenisVendor) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Nama Perusahaan / Vendor</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.namaPerusahaan) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Kategori Usaha</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.kategoriUsaha) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Waktu Pendaftaran</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.timestamp) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Arsip Dokumen (.ZIP)</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.fileName) + ' (' + escapeHtml_(info.fileSizeMB) + ' MB)</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Status Saat Ini</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;"><span style="background-color: #fff7ed; color: #c97207; padding: 3px 10px; border-radius: 12px; font-weight: bold; font-size: 12px;">' + escapeHtml_(info.status) + '</span></td></tr>',
    '    </table>',
    '    <p>Tim Procurement kami akan melakukan verifikasi kelengkapan dan keabsahan dokumen prakualifikasi Anda. Hasil verifikasi akan diinformasikan melalui email atau nomor WhatsApp resmi yang telah didaftarkan.</p>',
    '    <div style="background-color: #fff7ed; border-left: 4px solid #f19015; padding: 12px 16px; margin-top: 20px; font-size: 13px; color: #7c2d12;">',
    '      <strong>Catatan Kepatuhan:</strong> Seluruh proses registrasi dan prakualifikasi vendor tidak dikenakan biaya administrasi dalam bentuk apa pun. Harap abaikan permintaan transfer dana yang mengatasnamakan panitia pengadaan di luar kanal resmi perusahaan.',
    '    </div>',
    '    <p style="margin-top: 24px; font-size: 13px; color: #64748b;">Hormat kami,<br><strong>' + escapeHtml_(CONFIG.COMPANY_NAME) + '</strong></p>',
    '  </div>',
    '  <div style="background-color: #f8fafc; padding: 12px 24px; text-align: center; font-size: 11px; color: #94a3b8;">',
    '    Email ini dikirim secara otomatis oleh sistem. Mohon tidak membalas email ini.',
    '  </div>',
    '</div>'
  ].join('\n');

  const plainBody =
    'Yth. Bapak/Ibu ' + info.namaPic + ',\n\n' +
    'Pendaftaran vendor Anda di PT Etos Kreatif Indonesia telah kami terima.\n' +
    'ID Registrasi: ' + info.regId + '\n' +
    'Jenis Vendor: ' + info.jenisVendor + '\n' +
    'Nama Perusahaan / Vendor: ' + info.namaPerusahaan + '\n' +
    'Kategori Usaha: ' + info.kategoriUsaha + '\n' +
    'Waktu Daftar: ' + info.timestamp + '\n' +
    'Arsip Dokumen: ' + info.fileName + ' (' + info.fileSizeMB + ' MB)\n' +
    'Status: ' + info.status + '\n\n' +
    'Catatan Kepatuhan: Proses registrasi vendor tidak dikenakan biaya administrasi dalam bentuk apa pun.\n\n' +
    'Hormat kami,\n' + CONFIG.COMPANY_NAME;

  MailApp.sendEmail({
    to: info.to,
    subject: subject,
    body: plainBody,
    htmlBody: htmlBody
  });
}

function getOrCreateCategoryFolder_(parentFolder, categoryName) {
  const cleanCategory = sanitizeFileName_(categoryName || 'Lainnya');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const existing = parentFolder.getFoldersByName(cleanCategory);
    if (existing.hasNext()) {
      return existing.next();
    }
    return parentFolder.createFolder(cleanCategory);
  } finally {
    lock.releaseLock();
  }
}

function createJsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Verifikasi token Cloudflare Turnstile (opsional saat TURNSTILE_SECRET_KEY diisi).
 */
function verifyTurnstileToken_(token) {
  if (!token || String(token).trim() === '') return false;
  try {
    const res = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'post',
      payload: {
        secret: CONFIG.TURNSTILE_SECRET_KEY,
        response: String(token)
      },
      muteHttpExceptions: true
    });
    const data = JSON.parse(res.getContentText() || '{}');
    return data.success === true;
  } catch (err) {
    Logger.log('Turnstile verify error: ' + err.message);
    return false;
  }
}

/**
 * Cek magic bytes arsip ZIP ("PK", yaitu ASCII 80 dan 75).
 */
function isValidZipSignature_(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return bytes[0] === 80 && bytes[1] === 75 &&
    ((bytes[2] === 3 && bytes[3] === 4) ||
     (bytes[2] === 5 && bytes[3] === 6) ||
     (bytes[2] === 7 && bytes[3] === 8));
}

function sanitizeText_(str) {
  return String(str).trim().replace(/\s+/g, ' ');
}

function sanitizeFileName_(name) {
  return String(name).trim().replace(/[\\/:*?"<>|]/g, '_');
}

function preventFormulaInjection_(val) {
  const str = String(val);
  if (/^[=+\-@]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function escapeHtml_(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function authorizePermissions() {
  const folder = DriveApp.getFolderById(CONFIG.PARENT_FOLDER_ID);
  const sheet = getOrCreateVendorsSheet_();
  Logger.log('Izin OK. Folder Induk: ' + folder.getName() + ' | Sheet: ' + sheet.getName());
}
