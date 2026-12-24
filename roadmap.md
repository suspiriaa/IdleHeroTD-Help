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
> Not (2026-10-28): takim ekrani artik yeni takim motorunu kullaniyor (bkz. Proje 5b). Asagidaki `[~]` maddeler eski motora (`team-builder.ts`, `effect-models.ts`) aittir; eski motor yalnizca aramanin baslangic noktalarindan biri ve `analysis:compare` icin duruyor.
- [x] Build puanlama mantigini tanimla
- [x] Rank bazli oneri kurallari ekle
- [x] Sahip olunan hero'lara gore filtre ekle (takim motoru, `ownedOnly`: "Hesabimla" acikken yalniz sahip olunan hero'lar)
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
- [~] Test senaryolari yaz (`npm test` veri hattini, harita ve yerlesim hesabini, takim gorunumu modelini, arayuz bicimlemesini, rank olcegini ve motorun combat style kilit tablosunu kapsiyor; puanlama agirliklari ve React bilesenleri icin test yok)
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

## Proje 5a: Gorsel takim kurucu (2026-10-27)
- [x] Harita verisi oyundan: 7 harita resmi, harita basina 10 kule yeri ve dusman yollari, sahne konumundan resim pikseline donusum (`scripts/extract-map-assets.py`, `map_calibration.py`, `scene_math.py`, `map_names.py` -> `src/data/map-data.json`)
- [x] Hero resimleri (head / full), stat ikonlari ve bonussuz hero menzili (`hero_range.py`) oyundan; resimler `public/game-assets/` altinda; veri dosyalari ve resim klasoru birlikte, atomik yayinlanir (`scripts/pipeline/publish.mjs`)
- [x] Yerlesim: her hero kopyasi, menzilinin dusman yollarini kapsama oranina gore bir yere yerlestirilir (`src/lib/placement.ts`)
- [x] Gorunum katmani: motor sonucu -> pinler, takim seridi, synergy kartlari (`src/lib/team-view.ts`)
- [x] Yeni arayuz: Hedef -> Harita -> Rank; parcali rank kaydiricisi + sayi kutusu; miktarlar oyunun kendi metin bicimiyle (27 effect token'i `%`, 7'si duz sayi); TR / EN; `ErrorBoundary`
- [x] Gorsel dogrulama: 1440 ve 390 px ekran goruntuleri; pinler harita yerlerinde, 390 px'te yatay tasma yok
- [x] Testler: harita verisi, yerlesim, menzil, kalibrasyon, rank olcegi, takim gorunumu, arayuz bicimleri

## Proje 2-4: Upgrade rehberi v1 (2026-10-27)
- [x] Save katmani (`src/lib/save/`): save yalnizca tarayicida cozulur (Base64 -> gzip -> JSON; yapistirma, `.txt` ya da `.reg`); kisisel alanlar ve oyuncunun yazdigi isimler cozumden hemen sonra atilir; ACTk Obscured ve BigDouble degerleri okunur; modelin okudugu bir alan yoksa acik hata (sessiz 0 yok); v17 oncesi save icin "oyunu guncelle" mesaji
- [x] `npm run save:decode` v17 save'ini okuyor (registry salt okunur ya da verilen `.reg` / `.txt`) ve `forensics/NewUserData.v17.json` yaziyor; sayfayla ayni kodu kullaniyor
- [x] Upgrade veri hatti: `npm run game:sync` ayni calismada `src/data/upgrade-data.json` (9 agac, 330 hucre) ve para birimi ikonlarini yaziyor; roller alan imzasiyla bulunuyor; hucre sayilari `pipeline/expectations.json` > `upgradeCellCounts`
- [x] `pipeline/upgrade-model.json`: elle yazilmis, kanitli tablo (60 upgrade, 9 agac, formuller, maliyet sabitleri, `paramInputs`, rehberin onermedigi upgrade'ler icin `outOfScope` kapisi, `notModelled`); her kayitta IL kaniti (`sinif::metot` + IL offset) ve IL'e dayali testler
- [x] Ekonomi modeli (`src/lib/economy/`): oyunun dusman HP'si ve maliyet formulleri, log10 buyuk sayilar; gercek save'de dusman HP'si 1.4e-14 log10 icinde yeniden uretildi; her alimin degeri tek olcuyle: kazanilan dalga
- [x] Oneri motoru (`src/lib/advisor*`): para birimi basina 1 saatlik / 1 gunluk alim plani (dalga / maliyet sirali), seni tutan sey karti, sonraki hedefler, modellenmeyenler ve varsayimlar; kapsami disindaki upgrade'leri (butun gem upgrade'leri dahil) onermez
- [x] Yeni ekran `#upgrades` (Takim kurucu | Upgrade rehberi anahtari, secili ekran URL hash'inde), TR / EN, 390 px'te yatay tasma yok; uygulama depolama, ag ya da konsol kullanmiyor
- [x] README.md / README.tr.md: save'i alma adimlari, gizlilik, save scriptleri

## Proje 5b: Takim motoru - oyun formulleriyle takim (2026-10-27 / 28)
- [x] `pipeline/team-model/`: 19 elle yazilmis tablo (combat style'lar; synergy ve milestone birikimi; hero attribute'lari ve ascension; 42 hero skill'i, mastery, skill gucu ve zamanlamasi; hedef verimleri, oldurme kurallari, proc'lar ve gecme testi; dalgalar ve dusmanlar; harita perk'leri ve yerlesim bonuslari; hedef metotlarinin okudugu her save alani). Her sabitte `evidence` (`sinif::metot` + IL offset) ve durum (`verified`, `inferred`, `modelChoice` + gerekce); IL'e dayali testler dokumleri yeniden okur
- [x] Hesap katmani (`src/lib/team-account/`): save -> `TeamAccount` (hero rank, seviye, mastery, ascension, attribute; hesap seviyeleri ve bayraklari; harita perk'leri ve yerlesim slotlari; su anki ve en iyi dalga, kalkan cifti); `readMapPresets` (haritanin kayitli preset'leri); `neutralTeamAccount` (bonussuz yeni hesap)
- [x] Kapali form (`src/lib/team-eval/`): float32 birikimler (synergy her aktif sahip kopyasi icin carpilir, ust sinir yok), hero DPS, haritanin dusman yollarinda oldurme paylari (deterministik one-shot yarisi: 3 baslangic fazi, her biri 2 isinma + 6 sayilan dalga; ekstra boss dalgalari; takilan yarisi durduran olay butcesi), aura ve isaretler, super / ultra proc'lar, boss ve zamanli boss odulleri, oyunun cevrimdisi gecme testi, "neden bu takim" faktorleri. Birikimi float32 sinirini asan takim verim almaz (tasma korumasi)
- [x] Dalga simulasyonu (`src/lib/team-sim/`): ayni kurallar kare kare, oyunun rastgele zarlariyla, tohumlu; `simulateMean` tohumlu calistirmalarin ortalamasi (exp ve altin agir kuyruklu)
- [x] Arama (`src/lib/team-search/`, `src/workers/team-search.worker.ts`): kapali form uzerinde tohumlu yerel arama (baslangiclar: eski motorun secimi, oyunun ornek takimlari, oyuncunun preset'leri, hedef cekirdekleri), simulasyonla iki asamali yeniden siralama (8 takim x 8 tohum x 10 dalga, sonra 3 takim x 12 tohum x 40 dalga), yeniden siralamaya ayrilan zaman payi; `maxEvaluations` ile tekrarlanabilir. Arayuz min(4, cekirdek - 1) worker calistirip sonuclari birlestiriyor; hizli arama 4 sn (cevap degisiklikten sonra 5 sn icinde), derin arama 30 sn
- [x] Takim ekrani: hedef, harita, "Hesabimla" (save yukluyse), hero rank ve seviyesi (yeni hesap), farm dalgasi; haritada takim (style, Skill Support, menzil), YieldCard (gecer / gecemez, "bu dalgaya ulasan takim yok"), CompareCard (en iyi preset'in vs onerimiz, ayni hero seviyeleriyle), FactorCards ("neden bu takim"), durustluk satiri; save iki ekran arasinda paylasiliyor
- [x] Dogrulama raporu (yerel: `forensics/research/2026-10-27-team-formulas/validation.txt`): referans takimlar (ekran goruntusu preset'i, oyunun ornek takimlari, Barren Desert preset'leri) icin kapali form, eski motor ve simulasyon; duvara yakin top-8 geri cagirma; bilinen model bosluklari; gercek save'de hizli / derin arama dagilimi; oyun ici kontrol adimlari
- [x] Eski motor (`team-builder.ts`, `effect-models.ts`) degismedi; yalniz aramanin baslangic noktalarindan biri ve `analysis:compare` icin duruyor
- [x] Belgeler: README.md / README.tr.md (takim kurucu neyi hesapliyor, neyi hesaplamiyor, hesapla kullanim), yerel gelistirici belgesi (takim motoru mimarisi, yeni build'de `pipeline/team-model/` kanitlarinin yeniden dogrulanmasi)

## Proje 6a: v1.0 hazirligi (2026-12-24)
- [x] Kanit tasima araclari: `GameIl il-map` (eski build'in metotlarini govdelerine gore yeni build'e esler; durumlar identical / calleesChanged / changed / ambiguous / missing / uncalled, alanlar icin field; yeri belirsiz alanlar ayni govdeli metot ciftlerinin oylariyla), `GameIl member` (ad metot mu, alan mi, hicbiri mi), `npm run il:evidence -- list | report | dump | remap` (`remap --dry-run` yazmaz; acik ad varken ya da tablo eski build'de degilken remap hic yazmaz)
- [x] Yeni build dersleri: belirsiz rolde oyunun kullandigi sinif sahneden ve onu acan koddan bulunur, imza `Without` ile daraltilir, fixture varyanti eklenir (v17.1: pasif ikinci arastirma paneli, dalga sartli mastery hucreleri); type tree surumu oyun MonoBehaviour'larini tasiyan dosyalardan; `label` oyunun kendi surum sayisi (`lastVersionPlayed`); build'e bagli testler `PINNED_BUILDS` ile build basina degerler tutuyor
- [x] `save:heroes` ve `game:sync-combat-styles` v17 save'ine uyarlandi; combat style priors yeniden uretildi, eski motorun kayitli onerileri yeni priors'la yeniden kaydedildi (`engine-matrix.A.priors-v17.json`)
- [x] Kart siniri: "Hesabimla" aramada bir hero en fazla elindeki kart kadar noktada (min(copyCap, numCards)); elindeki karttan fazla kopya tutan preset `overCards`
- [x] Takim ekraninda surum notu: save takim verisinden baska bir oyun surumundense bir satir bunu soyluyor
- [x] Yayin paketi: Vite `base: './'`, React ve oyun verisi ayri parcalar, upgrade rehberi tembel yukleniyor (yuklenemezse yenileme onerisi), `package.json` 1.0.0, CI (`ci.yml`: build, test, `check:public`) ve GitHub Pages (`pages.yml`, Pages acilana kadar elle); CI'da siki sure butceli testler atlaniyor (`LOCAL_TIMING`)
- [x] v17.1 kabul edildi (build `c597294a228a43e8bbde7b33d029fb64`). Detay:
  - sitedeki veri v17.1;
  - `FIRST_CURRENT_VERSION` 17.1: daha eski save'ler "oyunu guncelleyip tekrar kaydet" mesaji aliyor;
  - v17.1'in iki yeni upgrade'i modelde.
- [x] Otomasyon artislari takim motorunda (Task 6):
  - `src/lib/team-eval/automation.ts` ve `goals-account-other.json` `automation` blogu;
  - altin Amount^2;
  - save'deki seviye sayiliyor; oyun sirasindaki yukselisi modellenmiyor.
- [x] Necromancer ve warlock cooldown buff'i menzildeki hero'lara (Task 7) ve veteran ve ballista mastery biriktiricileri (Task 8). On incelemeler `forensics/research/2026-12-24-v17-1/task7-*.md` ve `task8-*.md`.
- [x] Kaynak yorumlarindaki eski build adlari: denetim `forensics/research/2026-12-24-v17-1/comment-audit.md`, duzeltme Task 7 ve 8'den sonra.
- [ ] Yayin: GitHub Pages'in acilmasi ve ilk yayin

## Kapsam disi (v1.0 sonrasi)
Sira (2026-12-24'te kararlastirildi):
1. [ ] Canli skill buff'lari (hasar mastery'si dahil). 14 hero'nun (necromancer, titan, praetorian, warlord, ranger, deadeye, wizard, ninja, militia, druid, templar, forester, scout, dicemaster) hasar mastery terimleri yalniz canli vuruslarda calisiyor: hasar hedefi ve offline clear testi oyunun beklenen DPS'i `cl::bkq`, o da stat metotlarini `false` ile cagirip bu terimleri (ve temel skill buff'larini) oyunun kendisi gibi disarida birakiyor; hasar hedefinin mastery ile degismemesi dogru (`skill-mastery.json` `whens` > `liveHits`, `notModelled` > `damageMastery`). Yapildi (2026-12-24): scout cast vurusu (x 2.5*mp*L ve hedefin 4 birimlik cevresindeki her dusmana ayni vurus) yarista ve simulasyonda; praetorian'in canli ultra crit hasari (x (1 + 1.5*mp*L)) simulasyonda (kapali formun cok-vurus DPS'i `cl::bkq` crit'ini tutuyor, model secimi, olcumu tabloda). Acik: canli skill buff'lari, temel ve mastery, yarista ve simulasyonda: warlord, druid, wizard, templar, necromancer, titan, praetorian penceresi, deadeye, ranger, ninja, dicemaster, forester ve militia bleed (`goals.json` `notModelled` > `temporaryBuffs`). Bunlar yalniz gold, exp ve energy icin oldurme paylarini ve kacaklari degistirir, hasar hedefini asla. Bilinen sinir: kapali form cast vuruslarini ancak yaris oynandiginda, yani bir hero duz vurusla tek atista oldurdugunde sayiyor; duvara yakin cok-vurus bandinda scout'un ve oteki burst skill'lerin cast'leri yalniz simulasyonda
2. [ ] "Simdi ne yapmali". Asama 1 bitti (2026-12-24, rehberin altinda): oynanan haritanin varsayilan preset'i (`listDefaultPresets`; okunamazsa secilen hedef icin en iyi kayitli preset), takimdaki her hero icin sonraki milestone (altin maliyeti `formulas.heroLevel`, `dl::bpv` yinelemesiyle), sinerji kademesi ya da combat style acan sonraki rank, sonraki mastery seviyesi ve gerektirdigi rank; kazanc ayri bir worker'da kapali formla (`evaluateTeam`, kayitli kosunun dalgasinda, simulasyonsuz); ascension sartlari (panel, hero rank'i, ascend edilmis hero listesi) ve haftalik gorevler save'den (`pipeline/progress-model.json`). Alim onermiyor. Kalan: rank ve mastery adimlarinin suresi (rank EXP egrisi ve mastery ilerlemesi, 4. madde ile); adimlarin kazancini simulasyonla dogrulamak (bugun yalniz kapali form); ascension'in degeri (rank 1'e donus ile ascension puanlarinin getirisi); haftalik gorevlerin odulleri ve kademeye gore degisen gorev metinleri; oynanmayan haritalar icin ayni liste
3. [ ] Immortal Boss hedefi (oyun kodunda "PvP boss"): kural secici (haftanin kurali save'de `pvpBossModifier`: standart, bir sinifa yarim hasar, bir sinifa bagisik, yalniz skill ve buyu, yalniz bir sinif), puan sure icinde boss'a verilen toplam hasar; bagisik siniftaki hero hasar vermese de sinerji ve buff'lariyla destek olarak kalir. Kurallar, carpanlar, sure ve boss'un hareketi IL'den. Dogrulama: save her savastan sonra `pvpBossTrackedDamage_last`, `...Attacks_last`, `...Duration_last` ve crit sayilarini (normal / super / ultra / divine) yaziyor, model tahmini oyunun kendi olcumuyle karsilastirilabilir. "Yalniz skill ve buyu" kurali buyuler modellenene kadar eksik kalir
4. [ ] "Simdi ne yapmali" Asama 2, zaman olcusu: bir takimin bir dalgada dalga basina suresi (simulasyon) ve ondan saatlik gold / exp / energy geliri; hero rank XP egrisi (IL'den; sonraki sinerji kademesine ya da mastery'ye kac EXP, kac saat); basarim tanimlari (esik ve odul; oyun dosyalarindan yeni bir pipeline adimi, ilerleme sayaclari save'de `ach*`); listedeki her adim "kazanc / sure" ile siralanir. Asagidaki iki planin temeli
5. [ ] Oturum plani ("simdi ne kasmali"): energy, gold, exp kasmak, ilerlemek ya da mastery kasmak arasinda secim ve sirasi ("once su hero'lari level atlat, sonra energy kas, energy'yle sunu al"). Her etkinligin saatlik geliri (Asama 2) ve aldigi alimlarin degeri (rehberin "maliyet basina dalga" olcusu) bir ufuk boyunca karsilastirilir; hesabi alimlarla ilerletip yeniden degerlendiren bir hesap simulatoru gerekir. Eksik: mastery ilerleme kurallari (`skill-mastery.json` `notModelled` > `masteryProgress`) ve mastery puaninin geliri
6. [ ] Kosu plani (push stratejisi): asamalar ("gold takimiyla dalga X'te hero'lar seviye L'ye gelene kadar kas, sonra damage takimiyla ilerle, dalga Z'de prestige"), her asamanin takimi ve kosu ayarlari:
   - fonksiyonlar: save'de 8 yuva (`functionActive1..8`) ve 16 fonksiyon (`functionUnlocked*`: hero seviyesi otomatigi, idle damage / gold / energy / exp, goblin, producer, trainer, boss, alien, shadow, ultimus, supreme, prestige, wave perk, reklam); her birinin etkisi IL'den. Fonksiyonla cagrilan zamanli boss'larin (goblin hoarder, producer, trainer) sikligi bekleme surelerinden hesaplanabilir, bugun `goals.json` `notModelled` > `hoarderAndBossRates`
   - skill modu hero basina: otomatik, yalniz boss, kapali (preset ayarlari `targetSkillBossesOnly`, `targetNoSkills`, `targetFocusBosses`; bugun okunuyor ama modellenmiyor); yaris ve simulasyon bunu oynamali, arama Skill Support ve menzil gibi secmeli
   - boost'lar, reklam bonuslari ve buyuler (bugun `goals.json` `notModelled` > `spellsAdsEvents`)
   - kosu ici ekonomi: gold -> hero seviyesi (maliyet formulu var) -> DPS -> gecilen dalga dongusu, otomatik seviye atlatmanin gold'u hero'lara nasil dagittigi (IL), prestige puaninin dalgaya gore formulu ve ne zaman prestige yapilacagi
Digerleri:
- [ ] Mac ve Steam Deck (Proton) save'lerini okumak (Mac plist, Proton `user.reg`): denenecek gercek dosya yok. 2026-12-24'te Discord'da bir oyuncuya (BHAALU) plist destegi eklenecek diye soz verildi; erken surumu denemek isteyen oyuncu var
- [ ] Saat basi orani save'de olmayan para birimleri icin iki save farkindan gelir hesabi (bkz. Proje 2-4 devami)
- [ ] Buyuler ve boss rush'in kosu modu olarak modellenmesi
- [ ] Hedefleme ayari "boss'lara odaklan" (`targetFocusBosses`) yarista
- [ ] "Belirli bir hero'ya EXP" secenegi

## Acik Noktalar (takim motoru sonrasi)
Oyun ici olcumle dogrulanacak modelleme kararlari:
- [ ] `W`: aura ve isaret hero'sunun cooldown bittikten sonra canli bir hedefe ilk saldirisina kadar bekledigi sure (`skill-power.json` > `symbols.W`, `modelChoice`; oynanan dalgalarda olculuyor). Oyunda dogrulanmadi
- [ ] Oldurme payi ve yarisi (`goals.json` > `killRules.killShare`, `race`, `modelChoice`): hangi hero'nun oldurmeyi yaptigi. Oyun dagilimi gostermiyor; dolayli kontrol: oyunda gosterilen verimi YieldCard ile karsilastirmak (kontrol adimlari dogrulama raporunda)
- [ ] Ayni anda olan olaylarin sirasi (`goals.json` > `killRules.killShare.memberOrder`, `modelChoice`): kapali form, simulasyon ve preset karsilastirmasi uyeleri slot sirasina diziyor, boylece ayni takimin her sirasi ayni sonucu veriyor. Oyun `listActiveHeroes`'u preset'in kayitli sirasinda dolduruyor ama kare icindeki sira Unity'nin calistirma sirasi; IL bunu soylemiyor. Oldurme rolu belirsiz, Skill Support'suz bir preset'te baska bir sira verimi 0.5 log10'a kadar degistirebilir. Oyunda hangi hero'nun oldurmeleri aldigi gozlenmeli
Bilinen model bosluklari (kapali form - simulasyon ortalamasi, log10; dogrulama raporu):
- [ ] Duvara yakin exp: cok vuruslu olum noktasi tek bir nokta; oyunda olumler yola yayiliyor ve sonraki auralar daha cok sayiyor. Ekran goruntusu takimi, kendi duvarinin hemen altinda (12000; son gecis 12079): +0.26 / +0.36 (iki tohum seti); 11500'de 0. Bu tek yonlu durum; aramanin kendi takimlarinda bosluk iki yonlu, exp ve altin ±0.3'e kadar sapiyor. Arama duvara yakin bu yuzden takimlari 0.3 log10'a kadar yanlis siralayabilir; yeniden siralama simulasyonla duzeltiyor (top-8 icinde kaldigi surece)
- [ ] Iki durumlu oldurme rolleri: yaris oldurmeleri bir hero'da tutuyor, oyunda iki hero arasinda gidip geliyor. Ballista + 2 isaretci archer: -0.22; notr Island forester takimi (altin): -0.11. Bes, dort ya da bir archer'la isaretler 0.02 icinde
- [x] Duvara yakin aramanin en iyisi farm dalgasini gecemeyebiliyordu: arama artik gecen her takimi gecemeyen her takimin onune koyuyor; hicbiri gecmiyorsa YieldCard bunu soyluyor (`noClear`)
- [x] Hizli cevap farm dalgasini gecmeyen bir takimsa ya da hicbir takim dalgaya ulasmadiysa YieldCard "Derin ara"ya yonlendiriyor (2026-12-24'ten beri gecen hizli cevapta da: "daha guclu bir takim" satiri, `yield.deepHintStronger`); derin cevapta, baska ayarlarin sonucunda ve ayni ayar icin derin arama calisirken satir yok; derin arama kendiliginden baslamaz
- [x] Gecemeyen takimlar, kazansalar da kazanmasalar da, gecme testi paylarina gore siralaniyor (gecmeye en yakin once): enerji her dalgayi, altin ve exp bazi oldurmeleri oduyor, verime gore siralanan bir arama gecmeye dogru ilerlemiyor; hicbir takim gecemezse gosterilen takim gecmeye en yakin olan ve YieldCard bunu soyluyor
Diger:
- [ ] "Belirli bir hero'ya EXP" secenegi (bugun EXP hedefi takimin toplamini olcuyor; v1.0 sonrasi)
- [x] Ana paket boyutu: 2026-12-24'te paket bolundu (React ve oyun verisi ayri parcalar, upgrade rehberi tembel yukleniyor); takim modeli tablolari oyun verisi parcasinda
- [x] `readMapPresets` preset basina hata veriyor: okunamayan preset nedeniyle listeleniyor, haritanin diger preset'leri okunuyor; preset'ler kayitli Skill Support ve menzil ayarlariyla karsilastiriliyor
- [ ] Hizli aramanin sonucu makine yukune gore degisiyor (zaman butceli); derin arama daha kararli. Olcum (2026-12-24, ilk ekran: Energy, Island Hideout, rank 250, seviye 2500, dalga 1000; dort tohum, `maxEvaluations`): 150 degerlendirme 1.81-1.88, 300 1.95-2.05, 600 2.08-2.18, 1200 2.13-2.37, 2400 2.28-2.44 log10; derin arama 2.38-2.50. Yuklu bir tarayicida hizli arama 150 civarinda kalip 65 energy/dalga gosterdi (derin: 381). Hedef analizi tek basina 80-110 degerlendirme aliyor ve dort worker ayni analizi tekrarliyor; aramanin kendisini hizlandirmak acik
- [ ] Hizli arama duvara yakin az yuruyor: simulasyonla yeniden siralama 4 sn'nin cogunu aliyor (Barren Desert exp, rank 1500, dalga 12800: yaklasik 2 sn), gecen bir takim varken hizli arama onu bulamayabiliyor; derin arama buluyor; YieldCard bu durumda derin aramaya yonlendiriyor
- [ ] Skill Support Crusader'in saldiri istisnasi modellenmedi (`goals.json` > `notModelled` > `supportCrusaderAttack`)

## Acik Noktalar (Proje 5a sonrasi)
- [ ] Oyun Energy Super / Ultra Amount'u yuzde olarak yaziyor ("+35% Ultra Energy Amount"); `src/lib/effect-models.ts` ise bunu duz enerji sayiyor (varsayilanlar 15 / 35). Energy modeli puanlamada kullanilmadan once dogrulanmali
- [ ] Bazi proje etiketleri oyunun kendi ifadesinden farkli: "Energy Ultra Amount" (oyunda "Ultra Energy Amount"), "Kill Exp" (oyunda "Rank Exp")
- [x] Vite chunk boyutu uyarisi (2026-12-24'te paket bolundu, bkz. Proje 6a): `game-data.json`, `map-data.json`, `upgrade-data.json` ve `pipeline/upgrade-model.json` ana pakete giriyor; 2026-10-27 build'i 858.64 kB / 146.42 kB gzip (rehber ekranindan once yaklasik 636 kB / 101 kB). Rehber ekranini ve verisini dinamik import ile ayirmak bir secenek. 2026-10-28: takim modeli tablolari da ana pakette, 1601 kB / 286 kB gzip (arama worker'i ayri, 176 kB); bkz. Acik Noktalar (takim motoru sonrasi)
- [x] Harita bazli bonuslar ve harita perk'leri eski motorda modellenmedi; takim motoru onlari modelliyor (`pipeline/team-model/goals-maps.json`, bkz. Proje 5b)

## Acik Noktalar (Proje 2-4 sonrasi)
Oyun ici kontroller (yerel arastirma notlari, `forensics/research/2026-10-27-save-economy/findings.md` D.3):
- [ ] Kodun satin alinabilir saydigi upgrade'ler arayuzde gercekten var mi? Mastery > "Enemy HP scaling", Weekly > "Damage 2", Gems > "Damage" ve maliyetleri tutuyor mu bakilmali. Gercek bir save uzerindeki ilk hesapta 47 mastery puani harcanmamisken ucuz upgrade'ler alinmamis gorundu; ya gercek bir oneri degeri ya da kodda okunmamis bir kapi var
- [ ] Ucuz bir hasar seviyesi alininca hero hasari tahmin edilen carpan kadar artiyor mu
- [x] Oyun ici istatistik paneli save'deki saat basi rakamlarla ayni mi, prestige'de sifirlaniyor mu: kodda evet. Duraklatma ekranindaki saat basi EXP save'deki `currExpPerHour`; `bt::yr` onu `trackedExpGains / trackedTime x min(1, 0.40 + 0.03 x dakika)` olarak hesaplar ve prestige'de sifirlanir (save birebir tutuyor). Kosu ortalamasi oldugu icin bir takim degisikliginin etkisi birkac dakika arayla alinan iki save'in farkindan okunur (yerel `exp-rate.mjs`), 30 sn sonraki okumadan degil
- [ ] Takilma gercekten altin / hero seviyesi sinirli mi, otomatik seviye atlatma tum altini harciyor mu
- [ ] Hem mobilde hem PC'de oynayanlar icin registry kopyasi bulut kopyasindan ne siklikla eski
- [ ] 5000. dalga ve ustunde dusman kalkanlari yaygin bir takilma nedeni mi
- [ ] Hangi Astral harita perk grubu aktif (Remote Config belirliyor), donuyor mu
- [ ] Dalga perk kartlari ne siklikla geliyor, ne kadar guclu (modellenmedi)

Modellenmeyen sistemler (modelin `notModelled` listesi; sayfada da gosteriliyor):
- [ ] Runeler (rastgele duser, satin alinmaz; seviyeleri yalnizca `paramInputs` ile girer) ve rune master upgrade'leri
- [ ] Harita perk'leri ve yerlesim slotlari
- [ ] Hero attribute'lari ve ascension
- [ ] Buyuler, liderlik ikonlari, workshop, otomasyon
- [ ] Dalga perk'leri (yalnizca o kosuda gecerli)
- [ ] Kritik ve saldiri hizi (hero basina durum ister)
- [ ] Gelir upgrade'leri: enerji, exp, prestige gucu, token geliri (dolayli etki)
- [ ] Dusman kalkaninin sayisal etkisi (kart yalnizca uyarir)
- [ ] Supreme tech bonus hucreleri (tech upgrade'lerinin girdisi, tek basina onerilmez); turnuva rank exp ve gems rune odulu maliyet kurallari modelde yok (modellenen hicbir upgrade kullanmiyor)

Diger notlar:
- [ ] Boss dalgasina yakin kucuk etkiler tam sayi dalgada 0 kazandiriyor; siralama kesirli dalgayla yapiliyor, listede "<1 dalga" yaziyor
- [ ] Turnuva ve ultimus toplu alimlarinda tiklama basina 2e9 siniri modellenmedi (maliyet tarafinda temkinli fazla tahmin)
- [x] `scripts/pipeline/locate-game.mjs` Steam yolunu sorarken tam yol (`System32\reg.exe`) kullaniyor (2026-12-24'te kontrol edildi, zaten oyleydi; test adi duzeltildi)

Eski araclar:
- [x] `save:heroes` (`extract-save-heroes.mjs`) ve `game:sync-combat-styles` v17 save formatina uyarlandi (2026-12-24); onceki not: (v17'de hero rank verisi `listHeroDataActive`'den `listHeroDataPrefabs`'e tasindi; `save:heroes` artik yazilmayan `forensics/NewUserData.decoded.json` dosyasini okuyor)
- [ ] Oyun Energy Super / Ultra Amount'u yuzde olarak yaziyor, `src/lib/effect-models.ts` duz sayiyor: hala acik (yukaridaki Proje 5a notu); rehber bu modeli kullanmiyor, 2026-10-28'den beri takim ekrani da kullanmiyor (yalniz eski motor, aramanin bir baslangic noktasi)

## Sonraki Adimlar (agirlik ayari oncesi)
- A -> B karsilastirmasinda 120 senaryodan 117'sinde degisen oneri, veri duzeltmesinin etkisini gosterir; yeni onerilerin dogru oldugunun kaniti degildir
- Bir senaryonun skorunun dusmesi tek basina regresyon degildir (eski skorlarin bir kismi hatali amount'lardan geliyordu)
- Agirliklara (`team-builder.ts` sabitleri) dokunmadan once birkac temsili preset'i oyun ici sonuclarla karsilastirip dogrula

## Sonraki Projeler (sirali)
Her proje kendi tasarimiyla ayrica ele alinacak.
- [x] Proje 5a: Gorsel takim kurucu - harita verisi, yerlesim, oyun gorselleri ve yeni arayuz (2026-10-27, bkz. yukaridaki bolum)
- [x] Proje 2: Save / hesap durumu katmani - v1 tamam (2026-10-27): save tarayicida cozulur ve tipli hesap durumuna cevrilir (`src/lib/save/`); `save:decode` v17'ye uyarlandi; `save:heroes` ve `game:sync-combat-styles` 2026-12-24'te uyarlandi. Amount metotlarinin okudugu hero/hesap modifier'lari (combat style, ascension, mastery, harita perk'i, yerlesim) takim motorunda modellendi (Proje 5b); eski motor onlari hala dikkate almiyor
- [x] Proje 3: Ekonomi formulleri - v1 tamam (2026-10-27): dusman HP'si, upgrade maliyetleri ve etkileri, para birimi oranlari (`src/lib/economy/`). Kalan: modellenmeyen sistemler (bkz. Acik Noktalar, Proje 2-4 sonrasi)
- [x] Proje 4: Upgrade rehberi - v1 tamam (2026-10-27): durum, seni tutan sey, para birimi basina alim listeleri, sonraki hedefler (`src/lib/advisor*`, `#upgrades` ekrani)
- [x] Proje 5b: Team builder'in hesaba ve haritaya bagli kismi - takim motoru (2026-10-28, bkz. yukaridaki bolum): save'den sahip olunan hero'lar, rank'ler ve seviyeler, harita perk'leri ve yerlesim bonuslari, hero'larin dusman yollarina gore yeri, "Hesabimla" onerisi ve preset karsilastirmasi. Kalan: Acik Noktalar (takim motoru sonrasi)
- [ ] Proje 2-4 devami (v1.0 sonrasi): saat basi orani save'de olmayan para birimleri icin iki save yuklemesi arasindaki farktan gelir hesabi (`lastTimePlayed` uzerinden); sayfa hicbir sey saklamadigi icin iki save ayni oturumda yuklenmeli
- [ ] Proje 6: Web sitesi ve yayin - oyundan cikarilan gorseller (`public/game-assets/`), Ingilizce + Turkce arayuz, yayin paketi, CI ve Pages is akisi hazir (bkz. Proje 6a); kalan: v17.1'e gecis, Pages'in acilmasi ve yayin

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
