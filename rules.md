# Idle Hero TD Team Builder Rules

## Amac
Bu proje, oyuncularin rank seviyelerine ve mevcut hero havuzlarina gore daha rahat team build olusturmasini saglayan bir yardimci arayuz uretir.

## Urun Prensipleri
- Arayuz once kullanim kolayligini cozmeli, sonra gelismis optimizasyon eklenmeli.
- Ilk surum web tabanli olmali; hizli iterasyon ve kolay paylasim oncelikli.
- Veriye dayanmayan oneri yapilmamali; sheet veya dogrulanmis oyun verisi esas alinmali.
- Oyuncuya tek bir "en iyi takim" dayatilmamali; alternatif build yollari gosterilmeli.
- Her oneri mumkun oldugunca neden onerildigini aciklamali.

## Teknik Kurallar
- Ana dil `TypeScript` olacak.
- Ilk hedef platform masaustu tarayici; mobil uyum ikinci asamada yine desteklenecek.
- Veri modeli UI'dan ayrilmali; hero, synergy, rank, bonus ve build hesaplamalari bagimsiz katmanda tutulmali.
- Sheet verisi mumkunse donusturulmus yerel JSON dosyalarina alinmali.
- Erken asamada backend zorunlu degil; statik veri + client-side hesaplama ile baslanmali.
- Agir framework secimlerinden kacinilmali; hizli gelistirme oncelikli.

## UX Kurallari
- Oyuncu once rank'ini ve elindeki kahramanlari secebilmeli.
- Sonuc ekrani hem onerilen takim hem de alternatif takimlari gostermeli.
- Synergy bonuslari okunur etiketlerle gorunmeli.
- Filtreler acik ve hizli olmali: rank, hero sahipligi, rol, hasar tipi, ekonomi, utility.
- Karmasik tablolar dogrudan gosterilmemeli; ozet + detay acilim modeli tercih edilmeli.

## Dokumantasyon Kurallari
- Her onemli karar sonrasi `context.md` guncellenecek.
- Yapilan ve siradaki isler `roadmap.md` icinde isaretlenecek.
- Kurallar degisirse once bu dosya guncellenecek.

## Simdilik Onerilen Yon
- Stack: `TypeScript + React + Vite`
- UI: once sade component yapisi, ihtiyac olursa sonra `Tailwind CSS`
- State: baslangicta React state, ihtiyac olursa `Zustand`
- Veri: `data/*.json`
- Hesaplama: `src/lib/` altında saf fonksiyonlar
