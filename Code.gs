/**
 * ============================================================================
 * BACKEND API: PORTAL REGISTRASI VENDOR MANDIRI (E-PROCUREMENT PRAKUALIFIKASI)
 * Platform   : Google Apps Script (Web App)
 * Integrasi  : Google Drive + Google Sheets + MailApp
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
  // Jika standalone script, isi dengan Spreadsheet ID dari URL Sheets
  SPREADSHEET_ID: '',

  // Nama tab/sheet pada Google Sheets
  SHEET_NAME: 'Vendors',

  // Nama instansi/perusahaan untuk email konfirmasi
  COMPANY_NAME: 'Tim Pengadaan (e-Procurement)',

  // Zona waktu untuk penamaan folder dan timestamp
  TIMEZONE: 'Asia/Jakarta',

  // Batas ukuran file maksimal (25 MB dalam bytes)
  MAX_FILE_SIZE_BYTES: 25 * 1024 * 1024
};

const SHEET_HEADERS = [
  'ID Registrasi',
  'Tanggal Daftar',
  'Nama Perusahaan',
  'Kategori Bidang Usaha',
  'Nama PIC',
  'Email Aktif',
  'Nomor WhatsApp',
  'Alamat Lengkap',
  'Nama File PDF',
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
    message: 'e-Procurement Vendor Registration API is active.'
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

    // 2. Validasi kelengkapan field wajib
    const requiredFields = [
      { key: 'namaPerusahaan', label: 'Nama Perusahaan' },
      { key: 'kategoriUsaha', label: 'Kategori Bidang Usaha' },
      { key: 'namaPic', label: 'Nama PIC' },
      { key: 'email', label: 'Email Aktif' },
      { key: 'whatsapp', label: 'Nomor WhatsApp' },
      { key: 'alamat', label: 'Alamat Lengkap' },
      { key: 'fileName', label: 'Nama File PDF' },
      { key: 'fileData', label: 'File Dokumen PDF' }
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

    // Validasi ekstensi file PDF
    if (!originalFileName.toLowerCase().endsWith('.pdf')) {
      return createJsonResponse({
        status: 'error',
        message: 'Format file tidak didukung. Wajib mengunggah file .pdf'
      });
    }

    // 3. Decode Base64 PDF dan validasi ukuran & header PDF
    const base64Clean = String(payload.fileData).replace(/^data:[^;]+;base64,/, '');
    const fileBytes = Utilities.base64Decode(base64Clean);

    if (fileBytes.length > CONFIG.MAX_FILE_SIZE_BYTES) {
      return createJsonResponse({
        status: 'error',
        message: 'Ukuran file melebihi batas maksimal 25 MB.'
      });
    }

    // Verifikasi magic bytes "%PDF-" (hex: 25 50 44 46 2D)
    if (!isValidPdfSignature_(fileBytes)) {
      return createJsonResponse({
        status: 'error',
        message: 'File yang diunggah bukan dokumen PDF yang valid.'
      });
    }

    const fileSizeMB = (fileBytes.length / (1024 * 1024)).toFixed(2);
    const now = new Date();
    const datePrefix = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const timestampWib = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss') + ' WIB';
    const regId = 'REG-' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyyMMdd') + '-' +
      Math.floor(1000 + Math.random() * 9000);

    // 4. Buat folder baru di Google Drive dengan format: YYYY-MM-DD - Nama Perusahaan
    const parentFolder = DriveApp.getFolderById(CONFIG.PARENT_FOLDER_ID);
    const folderName = datePrefix + ' - ' + namaPerusahaan;
    const vendorFolder = parentFolder.createFolder(folderName);

    // 5. Simpan file PDF ke dalam folder baru tersebut
    const pdfBlob = Utilities.newBlob(fileBytes, 'application/pdf', originalFileName);
    const savedFile = vendorFolder.createFile(pdfBlob);
    const folderUrl = vendorFolder.getUrl();

    // 6. Catat data ke Google Sheets tab "Vendors"
    const sheet = getOrCreateVendorsSheet_();
    const statusAwal = 'Menunggu Verifikasi';

    const rowData = [
      regId,
      timestampWib,
      preventFormulaInjection_(namaPerusahaan),
      preventFormulaInjection_(kategoriUsaha),
      preventFormulaInjection_(namaPic),
      preventFormulaInjection_(email),
      "'" + whatsapp, // Prefix apostrof agar angka 0 / +62 tidak berubah format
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
      message: 'Pendaftaran vendor berhasil dikirim dan dokumen telah tersimpan.',
      data: {
        regId: regId,
        timestamp: timestampWib,
        namaPerusahaan: namaPerusahaan,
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

  // Jika baris pertama masih kosong, buat header otomatis
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SHEET_HEADERS);
    const headerRange = sheet.getRange(1, 1, 1, SHEET_HEADERS.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#064e3b');
    headerRange.setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

/**
 * Mengirim email konfirmasi otomatis ke vendor.
 */
function sendConfirmationEmail_(info) {
  const subject = '[e-Procurement] Konfirmasi Pendaftaran Vendor - ' + info.regId + ' (' + info.namaPerusahaan + ')';

  const htmlBody = [
    '<div style="font-family: Arial, Helvetica, sans-serif; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">',
    '  <div style="background-color: #064e3b; padding: 24px; color: #ffffff; border-bottom: 4px solid #d4af37;">',
    '    <h2 style="margin: 0; font-size: 20px;">Portal Registrasi Vendor Mandiri</h2>',
    '    <p style="margin: 6px 0 0; font-size: 13px; color: #d1fae5;">Tahap Prakualifikasi e-Procurement</p>',
    '  </div>',
    '  <div style="padding: 24px; color: #1e293b; line-height: 1.6;">',
    '    <p>Yth. Bapak/Ibu <strong>' + escapeHtml_(info.namaPic) + '</strong>,</p>',
    '    <p>Terima kasih telah melakukan registrasi vendor secara mandiri. Pendaftaran dan dokumen legalitas perusahaan Anda telah kami terima dengan rincian sebagai berikut:</p>',
    '    <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b; width: 40%;">ID Registrasi</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;"><strong>' + escapeHtml_(info.regId) + '</strong></td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Nama Perusahaan</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.namaPerusahaan) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Kategori Usaha</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.kategoriUsaha) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Waktu Pendaftaran</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.timestamp) + '</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Dokumen Terlampir</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">' + escapeHtml_(info.fileName) + ' (' + escapeHtml_(info.fileSizeMB) + ' MB)</td></tr>',
    '      <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Status Saat Ini</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;"><span style="background-color: #fef3c7; color: #92400e; padding: 3px 10px; border-radius: 12px; font-weight: bold; font-size: 12px;">' + escapeHtml_(info.status) + '</span></td></tr>',
    '    </table>',
    '    <p>Tim Procurement kami akan melakukan verifikasi kelengkapan dan keabsahan dokumen prakualifikasi Anda. Hasil verifikasi akan diinformasikan melalui email atau nomor WhatsApp resmi yang telah didaftarkan.</p>',
    '    <div style="background-color: #fffbeb; border-left: 4px solid #d4af37; padding: 12px 16px; margin-top: 20px; font-size: 13px; color: #78350f;">',
    '      <strong>Peringatan Anti-Penipuan:</strong> Seluruh proses registrasi dan prakualifikasi vendor adalah <strong>100% GRATIS (tanpa biaya apa pun)</strong>. Hati-hati terhadap pihak yang mengatasnamakan panitia pengadaan dan meminta imbalan atau transfer dana.',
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
    'Pendaftaran vendor Anda telah kami terima.\n' +
    'ID Registrasi: ' + info.regId + '\n' +
    'Nama Perusahaan: ' + info.namaPerusahaan + '\n' +
    'Kategori Usaha: ' + info.kategoriUsaha + '\n' +
    'Waktu Daftar: ' + info.timestamp + '\n' +
    'Dokumen: ' + info.fileName + ' (' + info.fileSizeMB + ' MB)\n' +
    'Status: ' + info.status + '\n\n' +
    'PERINGATAN ANTI-PENIPUAN: Proses registrasi vendor 100% GRATIS tanpa biaya apa pun.\n\n' +
    'Hormat kami,\n' + CONFIG.COMPANY_NAME;

  MailApp.sendEmail({
    to: info.to,
    subject: subject,
    body: plainBody,
    htmlBody: htmlBody
  });
}

/**
 * Helper: Membuat JSON response untuk Web App.
 */
function createJsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Helper: Cek magic bytes "%PDF-" di awal byte array.
 */
function isValidPdfSignature_(bytes) {
  if (!bytes || bytes.length < 5) return false;
  // Byte signed di GAS berkisar -128..127; ASCII %PDF- adalah [37, 80, 68, 70, 45]
  return bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70 && bytes[4] === 45;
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

/**
 * Jalankan fungsi ini SEKALI secara manual dari editor Apps Script
 * untuk memicu dialog izin (OAuth consent) Drive, Sheets, dan MailApp sebelum deploy.
 */
function authorizePermissions() {
  const folder = DriveApp.getFolderById(CONFIG.PARENT_FOLDER_ID);
  const sheet = getOrCreateVendorsSheet_();
  Logger.log('Izin OK. Folder Induk: ' + folder.getName() + ' | Sheet: ' + sheet.getName());
}
