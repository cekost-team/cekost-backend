// Menghitung tanggal jatuh tempo pertama yang tidak mendahului tanggal masuk.
// Contoh: masuk 20 Des, jatuh tempo tiap tanggal 1 -> tagihan pertama
// jatuh tempo 1 Jan, bukan 1 Des (sebelum penghuni masuk).
// Jam diset tengah hari UTC supaya tanggal tidak bergeser karena zona waktu.
function jatuhTempoPertama(tanggalMasuk, hariJatuhTempo) {
  const hari = Math.min(28, Math.max(1, Number(hariJatuhTempo) || 5));
  let tahun = tanggalMasuk.getFullYear();
  let bulan = tanggalMasuk.getMonth();
  if (hari < tanggalMasuk.getDate()) {
    bulan += 1;
    if (bulan > 11) { bulan = 0; tahun += 1; }
  }
  return new Date(Date.UTC(tahun, bulan, hari, 12, 0, 0));
}

function periodeDari(tanggal) {
  return `${tanggal.getUTCFullYear()}-${String(tanggal.getUTCMonth() + 1).padStart(2, '0')}`;
}

module.exports = { jatuhTempoPertama, periodeDari };