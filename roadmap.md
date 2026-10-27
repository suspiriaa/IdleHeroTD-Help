# Idle Hero TD Team Builder Roadmap

## Faz 0: Yon ve Kapsam
- [x] Veri kaynagini incele
- [x] Ana urun fikrini netlestir
- [x] Teknik yon oner
- [x] `rules.md` olustur
- [x] `context.md` olustur
- [x] `roadmap.md` olustur

## Faz 1: Veri Modeli
- [ ] Sheet sekmelerini sistematik cikar
- [x] Hero listesini normalize et
- [x] Synergy veri modelini tanimla
- [x] Rank ile ilgili veri alanlarini ayikla
- [x] JSON veri formatini belirle
- [x] Oyun master data'sindan app veri seti uret

## Faz 2: Proje Kurulumu
- [x] `React + TypeScript + Vite` projesini baslat
- [x] Klasor yapisini olustur
- [x] Ilk veri dosyalarini ekle
- [x] Basit layout ve tema kararini uygula

## Faz 3: Ilk Kullanilabilir Arayuz
- [x] Rank secici
- [x] Milestone secici
- [ ] Hero havuzu secici
- [x] Synergy filtreleri
- [x] Onerilen takim kartlari
- [x] Build detay paneli
- [x] Tek en mantikli yol secimi
- [x] 10 slot preset ve duplicate gosterimi

## Faz 4: Akilli Oneri Sistemi
- [x] Build puanlama mantigini tanimla
- [x] Rank bazli oneri kurallari ekle
- [ ] Sahip olunan hero'lara gore filtre ekle
- [ ] Alternatif build uretimi ekle
- [~] Gercek amount verileriyle skor modelini tamamlama
- [~] Effect family / partner family modelini derinlestir
- [~] Cross-unit normalization / ROI modelini derinlestir
- [~] Base profile + account modifiers mimarisini kur
- [~] Energy ailesi icin expected-value modelini derinlestir
- [~] Combat style secimini kullanici input'undan cikarip algoritmaya tasima
- [~] DPS ailesi icin expected-value modelini kur
- [~] EXP ailesi icin expected-value modelini kur

## Faz 5: Kalite ve Yayin
- [~] Test senaryolari yaz (veri hatti icin `npm test` var; oneri motoru ve UI icin yok)
- [ ] Ornek veri ile dogrulama yap
- [ ] UI iyilestirmeleri yap
- [ ] Paylasilabilir build ciktisi uret

## Faz 6: Oyun Verisi Cekme
- [x] Assembly tarama araci yaz
- [x] `HeroData` ve ilgili tipleri tespit et
- [x] `HeroData` odakli extractor yaz
- [ ] `DataManager` state yapisini ayikla
- [x] `data.unity3d` veya asset kaynaklarini incele
- [x] Oyun verisini sheet yerine birincil kaynak yap
- [x] Gercek synergy unlock ranklarini IL'den ayikla (v17.02'den beri slot rank'lari synergy cell'lerinin `rankReq` alanindan okunuyor; `HeroManager.synergyRequiredRanks` slot basina degil tier basina bir rank tutan 9 elemanli liste, slot rank'lari onunla capraz kontrol ediliyor)

## Proje 1: Acik kaynaga hazirlik ve veri hatti v17.02 (2026-10-26 / 27)
- [x] Repo public'e guvenli: `forensics/` yerel ve ignore'da; kisisel veri, token, oyun binary'si ve decompile dokumu takip edilmiyor
- [x] `npm run check:public` (takip edilen + takip edilmeyen-ignore edilmemis + staged icerik taramasi; 0 bulgu)
- [x] Tek komutla veri hatti: `npm run game:sync` (oyunu bul, snapshot, GameIl index, master data, GameIl amounts, dogrula, diff raporu, atomik yazma)
- [x] Obfuscation'a dayanikli: sinif alan imzasiyla, amount metodu parametre imzasi + cagri noktasiyla, enum alan tipiyle bulunuyor; sabit obfuscated ad / script path id yok
- [x] Surum damgasi: `game-data.json` > `source` (build guid, Steam build id, Unity surumu); yerel yol yok
- [x] IL yorumlayici (`tools/GameIl`) + elle dogrulanmis `analysis/effect-amount-golden.json`; iki build'de calisiyor
- [x] Eksik veri kurali: kullanilan hucre cozulemezse pipeline durur, en yakin slottan doldurma yok
- [x] Combat style unlock tablosu oyun verisinden (`combatStyleUnlockRanks`), koddaki elle tablo kaldirildi
- [x] Oneri degisimi olcumu: `npm run analysis:compare`; A -> B (extractor duzeltmeleri) ve B -> C (v17.02 denge) raporlari
- [x] Testler: `npm test` (`node --test`), gercek oyun gerektirenler `IDLEHERO_REAL_TESTS=1` ile
- [x] Acik kaynak dosyalari: `LICENSE` (MIT), `NOTICE`, `README.md` / `README.tr.md`
- [x] Belgeler guncel: `context.md`, `roadmap.md`
- [x] LICENSE telif sahibi: `suspiria`
- [x] Ilk commit ve private GitHub reposu (`IdleHeroTD-Help`)

## Sonraki Adimlar (agirlik ayari oncesi)
- A -> B karsilastirmasinda 120 senaryodan 117'sinde degisen oneri, veri duzeltmesinin etkisini gosterir; yeni onerilerin dogru oldugunun kaniti degildir
- Bir senaryonun skorunun dusmesi tek basina regresyon degildir (eski skorlarin bir kismi hatali amount'lardan geliyordu)
- Agirliklara (`team-builder.ts` sabitleri) dokunmadan once birkac temsili preset'i oyun ici sonuclarla karsilastirip dogrula

## Sonraki Projeler (sirali)
Her proje kendi tasarimiyla ayrica ele alinacak.
- [ ] Proje 2: Save / hesap durumu katmani - save'i okuyup oyuncunun tum durumunu cikarir (v17.02 save formati: rank verisi `listHeroDataPrefabs`'te; `save:*` scriptleri yeni formata uyarlanacak; amount metotlarinin okudugu hero/hesap modifier'larinin kaynagi)
- [ ] Proje 3: Ekonomi formulleri - dusman cani, upgrade maliyet/etki, kazanclar; amount modifier'larinin (combat style, ascension, mastery, harita perk'i, yerlesim) modellenmesi
- [ ] Proje 4: Upgrade rehberi - oyuncunun durumundan teshis (ne tutuyor) ve sirali, gerekceli upgrade onerisi
- [ ] Proje 5: Team builder (harita ve yerlesim dahil) - harita, hero'lar arasi uzaklik ve yerlesim bonusu, "benim hesabim" onerisi
- [ ] Proje 6: Web sitesi ve yayin - Ingilizce + Turkce arayuz, oyundan cikarilan gorseller (`public/game-assets/`), yayin

## Calisma Sirasi
1. Sheet verisini yapilandir
2. Veri modelini sabitle
3. UI iskeletini kur
4. Oneri motorunu ekle
5. Ince ayar ve paylasim ozelliklerini ekle

## Not
Bu dosyada yapilan isler isaretlenecek. Her onemli ilerlemeden sonra guncellenecek.

## Son Guncelleme
- [x] Registry export workspace'e alindi
- [x] `NewUserData_h991587992` base64 + gzip save payload'i decode edildi
- [x] `forensics/NewUserData.decoded.json` uretildi
- [x] `forensics/NewUserData.heroes.json` uretildi
- [x] `forensics/master-game-data.json` uretildi
- [x] `HeroManager` icinden `milestoneRequiredLevels` ayiklandi
- [x] `GAONBCBNHEF` effect enum'u isimlendirildi
- [x] `HeroSelectedSynergyCell.updCell()` icinden synergy unlock ranklari ayiklandi
- [x] `src/data/game-data.json` uretildi
- [x] Web app master game data ile calisir hale geldi
- [x] Ilk gercek effect amount tablolari ayiklandi (hatali cikti; 2026-10-26'da IL yorumlayiciyla yeniden uretildi)
- [x] Kullanilan tum synergy effect isimleri icin amount coverage saglandi
- [x] Kullanilan tum milestone effect isimleri icin amount coverage saglandi
- [x] Team-builder subtype-aware secim mantigina tasindi
- [x] Milestone siniri secilebilir hale getirildi ve skor motoruna baglandi
- [ ] Save icindeki synergy ve milestone state alanlari ayrintili modellenmedi
- [ ] Farkli alt effect unit'leri icin runtime beklenen deger / ROI modeli eklenmedi
- [x] `effectToken` ve `effectFamily` metadata'si veri setine eklendi
- [x] Partner family destekleri skor modeline baglandi
- [x] Ilk family ROI ve hero stat normalization katmani eklendi
- [ ] Farkli alt effect unit'leri icin gercek runtime ROI modeli tamamlanmadi
- [x] `base profile` ve opsiyonel `account modifiers` yapisi belgelere ve kod iskeletine tasindi
- [x] `energy` ailesi icin ilk expected-value modeli eklendi
- [ ] `energy` hero-specific trigger matematigi runtime verisiyle dogrulanmadi
- [x] `energy` hook'lari skill metadata ile uptime-duyarli hale getirildi
- [x] `energy` icin aciklanabilir breakdown UI'a baglandi
- [x] `energy` hero hook contributor breakdown'i UI'a baglandi
- [x] Preset modeli `slot/count` bazina tasindi; duplicate hero'lar artik synergy hesabina giriyor
- [x] Screenshot preset'i kalici energy test case olarak eklendi
- [x] Preset karsilastirma scripti eklendi (2026-10-26'da yerine motoru gercekten calistiran `npm run analysis:compare` geldi)
- [x] Combat style save presetlerinden prior olarak uretilmeye baslandi
- [x] Combat style secimi kullanici secimi olmaktan cikarilip algoritmaya baglandi
- [x] Combat style icin `hero max rank cap` secici eklendi
- [x] Combat style cap mantigi manuel unlock tablosu ile override edildi
- [x] Gercek combat style unlock rank'lari asset icinden ayiklandi (artik pipeline uretiyor; `game-data.json` > `combatStyleUnlockRanks`)
- [x] Preset kartlarinda hero bazli `Auto style` gosterimi eklendi
- [x] Rank / milestone secicileri daha kompakt yatay scroll yapisina tasindi
- [x] Rank `250` / `Energy` screenshot preset'i ile motor preset'i ayni skor modeli altinda karsilastirildi
- [ ] `energy` review/test bekleniyor; sonraki faza gecis oncesi oyun ici test edilecek
- [ ] Oncelik sirasina gore sonraki aileler: `dps`, sonra `exp`
