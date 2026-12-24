# Idle Hero TD Team Builder Context

> Not (2026-10-27): Bu dosya calisma gunlugudur ve eski bolumleri tarihseldir. Veri hatti 2026-10-26'da
> bastan yazildi: `sync-game-data.mjs`, `parse-effect-values.mjs`, `combine-effect-values.mjs`,
> `compare-preset.mjs`, `analysis/*Tmp` araclari, `tools/GameDataInspector` ve `csv/` repodan cikarildi
> (csv, analysis dokumleri/Tmp araclari ve GameDataInspector yerelde `forensics/legacy/` altinda duruyor). Yerlerine `npm run game:sync` hatti ve
> `tools/GameIl` geldi. Guncel durum icin "Degisiklik Gunlugu > 2026-10-26 / 2026-10-27" bolumune bak.

## Proje Ozeti
Amac, Idle Hero TD oyuncularinin rank seviyelerine gore uygun team build kurmasini kolaylastiran bir yardimci arayuz gelistirmek.

## Incelenen Kaynaklar
- Google Sheet: `IdleHeroTD Data Sheet`
- Incelenen sekme: `gid=693593389`
- Sheet icinde gorulen ana veri yapisi:
  - `Hero Synergy`
  - `Level`
  - `Synergy Type`
  - `Amount`
  - `Hero 1`
  - `Hero 2`
  - `Hero 3`
- Sheet'te gorulen ornek mantik:
  - Tier bazli synergy setleri var
  - Bonuslar `Global` ve `Personal` gibi ayriliyor
  - Damage, crit chance, attack speed, skill cooldown, energy income, gold, exp gibi istatistikler etkileniyor
  - Bazi synergy'ler 1 hero, bazilari 2-3 hero kombinasyonu istiyor
- Yerel CSV kaynaklari (tarihsel; 2026-10-26'da repodan cikarildi, yerelde `forensics/legacy/csv/` altinda, artik kullanilmiyor):
  - `csv/IdleHeroTD Data Sheet - Synergies.csv`
  - `csv/IdleHeroTD Data Sheet - Milestones.csv`
  - diger destekleyici csv'ler

## Oyun Kurulumu Hakkinda
- Oyun yolu: `C:\Program Files (x86)\Steam\steamapps\common\Idle Hero TD`
- Yapi bir `Unity` build'i gibi gorunuyor
- Windows build klasoru mevcut
- Ham veri su asamada dogrudan okunabilir formatta degil; baslangic icin sheet merkezli ilerlemek daha verimli
- Yerel oyun dosyalarinda kritik kaynaklar bulundu:
  - `IdleHeroTD_Data/Managed/Assembly-CSharp.dll`
  - `IdleHeroTD_Data/data.unity3d`

## Oyun Verisi Arastirmasi
- (Tarihsel) `tools/GameDataInspector` adli bir assembly inspector ve `analysis/assembly-inspection.txt` dokumu olusturulmustu; ikisi de 2026-10-26'da repodan cikarildi (yerelde `forensics/legacy/` altinda). Yerini `tools/GameIl` aldi
- Workspace icine kopyalanan forensic dosyalari:
  - `forensics/Player.log`
  - `forensics/RemoteConfigCache.json`
  - `forensics/IdleHeroTD.reg`
- Yeni save yardimci scriptleri:
  - `scripts/decode-reg-save.mjs`
  - `scripts/extract-save-heroes.mjs`
- Master data extractor:
  - `scripts/extract-master-data.py` (2026-10-26'da yeniden yazildi: snapshot'tan okur, sinif/enum adlarini `GameIl index` ciktisindan alir, sabit isim tablosu yok)
- Inspector ile cikarilan ana bulgular:
  - `HeroData` adli bir tip var
  - `HeroData` icinde dogrudan rank alanlari bulunuyor:
    - `rank`
    - `rankDamage`
    - `rankEnergyIncome`
    - `rankKillGold`
    - `rankSkillCooldown`
    - `rankSuperGoldChance`
    - `rankUltra...`
  - `HeroManager` icinde toplam etkiler bulunuyor:
    - `milestoneDamageAll`
    - `milestoneEnergyIncomeAll`
    - `synergyDamageAll`
    - `synergyEnergyIncomeAll`
    - `milestoneRequiredLevels`
  - `DataManager` icinde state ve preset alanlari bulunuyor:
    - `listHeroDataActive`
    - `mapXPresetYHeroData`
    - `hasSynergy1..16`
  - `HeroData` JSON tabanli serialize ediliyor:
    - `loadData(string)` -> `JsonUtility.FromJsonOverwrite`
    - `saveData()` -> `JsonUtility.ToJson`
  - `DataManager` tarafinda `PlayerPrefs::GetString` cagrisi goruldu
  - Bu da aktif hero verisinin save tarafinda JSON string olarak tutuluyor olabilecegini gosteriyor
  - UI tarafinda da ilgili paneller acikca goruluyor:
    - `HeroMenuSynergyCell`
    - `HeroSelectedRankPanel`
    - `HeroSelectedLevelMilestoneCell`
    - `HeroSelectedSynergyCell`
  - Bagli enum tipleri cozuldu (eski build'deki obfuscated adlar: `PCNPCLBDLIH` = hero enum, `JFPKHKMDFGE` = combat style enum; v17.02'de enum adlari okunur: `HeroId`, `CombatStyle`, `HeroUpgrade`; pipeline bunlari alan tiplerinden bulur, adlar kodda sabit yazili degil)

## Save / Registry Bulgulari
- Save klasoru bulundu:
  - `%USERPROFILE%\AppData\LocalLow\Swell Games LLC\IdleHeroTD`
- Registry anahtari bulundu:
  - `HKCU\Software\Swell Games LLC\IdleHeroTD`
- `NewUserData_h991587992` degeri workspace'e export edildi:
  - `forensics/IdleHeroTD.reg`
- Bu kayit `H4sIA...` ile baslayan base64 + gzip formatli bir payload tasiyor
- `Player.log` bunu dogruluyor:
  - `loaded new user data compression`
  - `6.71M (.json after decompression)`
- Decode zinciri artik calisiyor:
  - `npm run save:decode` (tarihsel: bu decode eski formati yaziyordu; 2026-10-27'den beri v17 save'ini okuyup `forensics/NewUserData.v17.json` yaziyor, bkz. gunluk > Proje 2-4)
  - eski cikti: `forensics/NewUserData.decoded.json`
- Decode edilen save JSON'unda 1489 top-level alan bulundu
- Tepe seviye onemli alanlar:
  - `listHeroDataActive`
  - `listHeroDataPrefabs`
  - `listHeroDataRemoved`
  - `mapXPresetYHeroData`
  - map perk / slot bonus alanlari
- `listHeroDataActive` ve preset alanlari `HeroData` JSON string listeleri olarak tutuluyor
- `HeroData` icindeki sayisal alanlar obfuscate edilmis:
  - gercek deger = `hiddenValue XOR currentCryptoKey`
- Bu obfuscation save extractor tarafinda dogrulandi
- Yeni hero extractor:
  - `npm run save:heroes`
  - cikti: `forensics/NewUserData.heroes.json`
- Cikarilan guncel save ozeti:
  - `10` aktif hero
  - `42` hero prefab kaydi
  - `63` preset
- Aktif hero kayitlarinda okunabilir alanlar:
  - `heroId`
  - `combatStyle`
  - `rank`
  - `rankDamage`
  - `rankAttSpeed`
  - `rankSkillCooldown`
  - `rankKillGold`
  - `rankKillExp`
  - `rankEnergyIncome`
  - `rankDamage2`
  - `rankKillGold2`
  - `rankKillExp2`
- Not:
  - `heroPrefabs` listesinde su an butun `heroId` alanlari `0` gorunuyor; bunun gercek prefab veri tablosu mu yoksa baska bir placeholder/cache yapi mi oldugu henuz net degil
- Save icindeki `presets` yapisi combat style cikarmak icin kullanilabilir durumda
  - `src/data/combat-style-priors.json` save presetlerinden uretiliyor
  - uretim scripti: `scripts/generate-combat-style-priors.mjs`
  - npm komutu: `npm run game:sync-combat-styles`
  - bu dosya hero bazli:
    - genel style sayimlarini
    - rank'e gore style orneklerini
    tutuyor
  - combat style artik kullanici secimi degil; algoritma tarafinda otomatik seciliyor
  - mevcut otomatik secim mantigi:
    - hero'nun save presetlerinden gelen style prior'lari
    - secili rank'e yakin style ornekleri
    - secili effect icin style semantic agirliklari
    - hero'nun skill/uptime ve aktif synergy katilimi
    birlikte puanlaniyor
  - yeni olarak `hero max rank cap` secimi eklendi
    - bu deger combat style havuzunu sinirlamak icin kullaniliyor
    - style cap mantigi artik once manuel unlock tablosuna bakiyor
    - ornek:
      - `terminator = 1500`
      - `businessMagnate = 4000`
    - manuel tabloda olmayan style'larda fallback olarak save presetlerindeki en erken gozlem rank'i kullaniliyor
    - (tarihsel) bu tablo o gunlerde uygulama icinde gecici olarak elle tutuluyordu; 2026-10-26'dan beri `game-data.json` icindeki `combatStyleUnlockRanks` alanindan okunuyor (pipeline asset'ten uretiyor) ve koddaki elle yazilmis tablo kaldirildi
  - bu plan su an `src/lib/team-builder.ts` icinde preset skoruna dahil
  - UI tarafinda her hero kartinda `Auto style` gosteriliyor
  - rank, milestone ve hero-rank cap secicileri artik yatay scroll ile daha kompakt gosteriliyor
  - daha sonra combat style unlock rank'lari oyunun asset'inden dogrudan cikarildi
    - kaynak: `forensics/data.unity3d`
    - (eski build'de) script class: `HeroSelectedCombatStyleCell`, script path id `2076`; serialized `rankReq` + `combatStyle` alanlari okunabildi
    - cikti: `forensics/combat-style-unlocks.json` (yerel eski dosya; yeni hat sinifi path id ile degil, `combatStyle` + `rankReq` alan imzasiyla bulur)
  - gercek unlock ornekleri:
    - `synergizer = 75`
    - `goldProducer = 100`
    - `archmage = 200`
    - `commander = 300`
    - `expFactory = 500`
    - `terminator = 750`
    - `businessMagnate = 4000`
  - combat style cap mantigi artik save gozleminden once bu gercek asset tablosuna bakiyor
  - onceki manuel/gecici style unlock varsayimlari bu tabloyla degistirildi

## Asset / Master Data Bulgulari
- `forensics/data.unity3d` dosyasi `UnityFS` formatinda acildi
- Workspace icinde kopya alindi:
  - `forensics/data.unity3d`
  - `forensics/Assembly-CSharp.dll`
- `UnityPy` + `TypeTreeGeneratorAPI` ile asset okuma acildi
- Oyun icindeki gercek hero prefab hiyerarsisi bulundu:
  - `HERO PREFABS`
  - alt kategoriler:
    - `melee`
    - `mage`
    - `range`
- Bu kategorilerin altinda gercek hero prefab isimleri bulundu:
  - `militia (1h sword medium)`
  - `viking (1h sword medium)`
  - `apprentice (battle)`
  - `scout (fast)`
  - `deadeye`
  - ve digerleri
- `Hero` MonoBehaviour ve `HeroData` MonoBehaviour typetree ile okunabildi
- `Hero` component'inden cikarilan guvenilir master alanlar:
  - `heroName`
  - `heroId`
  - `heroRarity`
  - `pronoun`
  - `backstory`
  - `baseCost`
  - `baseDpsRatio`
  - `baseAttSpeed`
  - `baseRangeRatio`
  - `baseCritChance`
  - `skillTitle`
  - `baseSkillActiveTime`
  - `baseSkillCooldownTime`
  - `skillPowerBonusEffect`
  - `skillMasteryBaseReqVal`
  - `listMilestoneUpgrades`
  - `synergyHero1..16`
  - `synergyUpgrade1..16`
- `GAONBCBNHEF` enum'u (eski build adi; v17.02'de `HeroUpgrade`) tam olarak cozuldu
  - bu enum milestone ve synergy upgrade effect kimliklerini temsil ediyor
  - ornekler:
    - `damage_global = 0`
    - `skillCd_personal = 12`
    - `energyIncome_global = 40`
    - `instantSpell_timeWarp = 63`
- `HeroManager` asset component'i de okunabildi
  - gercek global milestone level breakpoints bulundu:
    - `25`
    - `75`
    - `150`
    - `250`
    - `500`
    - `750`
    - `1000`
    - `1500`
    - `2000`
    - `2500`
    - `3000`
    - `3500`
    - `4000`
    - `5000`
    - `6000`
    - `7500`
    - `10000`
- Uretilen master data cikti dosyasi (eski build; yerel dosya, `npm run game:sync:legacy` bunu okur; yeni hatta `forensics/work/<buildGuid>/master.json`):
  - `forensics/master-game-data.json`
- Bu dosya su anda sunlari iceriyor:
  - `42` hero
  - her hero icin milestone effect ID ve isimleri
  - her hero icin 16 synergy slotu
  - her synergy icin uye hero isimleri
  - global `milestoneRequiredLevels`
  - `synergyRequiredRankBySlot`
  - `rankOptions`
- Ornek dogrulamalar:
  - `Militia` ilk synergy:
    - `damage_global`
    - uyeler: `Militia + Apprentice`
  - `Scout` ilk synergy:
    - `damage_personal`
    - uyeler: `Scout + Hunter`
  - `Deadeye` ilk synergy:
    - `skillCd_personal`
    - uyeler: `Deadeye + Dicemaster`
- Onemli not:
  - `HeroData` prefab uzerindeki `combatStyle` alanlari su an tum orneklerde `balanced` gorunuyor
  - bu alan prefab default'u olabilir; master style verisi olarak henuz guvenilir kabul edilmemeli
  - bu yuzden combat style otomasyonu su an prefab default'u yerine save/preset kaynakli prior + heuristik model kullaniyor

## Gercek Synergy Unlock Ranklari
- (Tarihsel, eski build) `HeroSelectedSynergyCell.updCell()` IL'i parse edilerek slot bazli unlock rank mapping cikarildi
- Cikan gercek mapping:
  - slot `1` -> rank `1` (assembly'de `0`, UI'da default unlock gibi davraniliyor)
  - slot `2` -> rank `1`
  - slot `3` -> rank `15`
  - slot `4` -> rank `15`
  - slot `5` -> rank `50`
  - slot `6` -> rank `50`
  - slot `7` -> rank `100`
  - slot `8` -> rank `100`
  - slot `9` -> rank `150`
  - slot `10` -> rank `150`
  - slot `11` -> rank `250`
  - slot `12` -> rank `250`
  - slot `13` -> rank `500`
  - slot `14` -> rank `500`
  - slot `15` -> rank `1000`
  - slot `16` -> rank `1500`
- Bu mapping artik kodda sabit yazili degil: v17.02 asset'inde her slotun rank'i synergy cell'inin `rankReq` alanindan okunuyor ve `HeroManager.synergyRequiredRanks` ile capraz kontrol ediliyor (degerler ayni). `synergyRequiredRanks` slot basina degil tier basina bir rank tutan 9 elemanli bir liste (0, 15, 50, 100, 150, 250, 500, 1000, 1500). `game-data.json` her synergy kaydinda `requiredRank` olarak tasiyor

## Web App Veri Gecisi
- Veri `npm run game:sync` ile uretiliyor (`scripts/game-sync.mjs`; eski `scripts/sync-game-data.mjs` 2026-10-26'da kaldirildi)
- Hat: oyunu bul -> snapshot -> `GameIl index` -> master data (Python) -> `GameIl amounts` -> build / dogrula / diff raporu -> atomik yazma
- `src/data/game-data.json` su alanlari iceriyor:
  - `source` (oyun build kimligi, Steam build id, Unity surumu; yerel yol yok)
  - `rankOptions`
  - `milestoneLevels`
  - `combatStyleUnlockRanks`
  - `heroes`
  - `synergies`
- Synergy'ler eski sheet JSON'larindan degil, oyunun master prefab verisinden normalize ediliyor
- Veri ozeti (v17.02):
  - `42` hero
  - `638` unique synergy
  - `17` milestone seviyesi
  - `28` combat style unlock kaydi

## Web App Durumu
- `src/App.tsx` artik `src/data/game-data.json` kullaniyor
- `src/lib/types.ts` ve `src/lib/team-builder.ts` master data odakli olarak yeniden yazildi
- Uygulama akisi artik:
  - rank sec
  - hedef etki sec
  - bu rankta acik gercek oyun synergy'lerini listele
  - secilen synergy icin 5 hero icinde en yuksek etkilesimi veren preset'i hesapla
- Skor modeli su an effect-weight + aktif synergy bindirme + hero base stat fit + milestone affinity uzerinden ilerliyor
- Onemli not:
  - Elimizde effect type ve unlock verisi gercek oyundan geliyor
  - (tarihsel) Ancak bircok synergy/milestone icin ham `amount` degerleri henuz asset extract'te yoktu; 2026-10-26'dan beri `GameIl amounts` bunlari oyunun kendi amount metotlarindan uretiyor
  - Bu yuzden mevcut "en iyi preset" motoru tamamen oyun verisinden besleniyor ama agirliklandirma halen heuristik

## Kullanilan Komutlar
- `npm run game:sync` / `npm run game:sync:legacy`
- `npm run analysis:compare`
- `npm test` / `npm run check:public` / `npm run build`

## Effect Amount Arastirmasi
- (Tarihsel, eski build) amount metotlari `DDACKPKBCIF::JGMGIHLJBFI` (synergy) ve `DDACKPKBCIF::DAJHKHHJAGK` (milestone) idi. Bunlarin IL dokumu ve `analysis/ExtractEffectValuesTmp` araci yerelde `forensics/legacy/` altina tasindi, `parse-effect-values.mjs` ve `combine-effect-values.mjs` silindi (2026-10-26): ciktilari hataliydi, ayrintisi 2026-10-26 gunlugunde
- Yerine `tools/GameIl` IL yorumlayicisi geldi: amount metotlari parametre imzasi + cagri noktasiyla bulunur (v17.02'de `ci::bcq` synergy, `ci::bco` milestone; bu adlar build'e ozeldir, kodda sabit yazili degildir) ve gercekten calistirilir
- Cikti: `forensics/work/<buildGuid>/amounts.json` (amount tablolari + hucre bazli bagimlilik raporu)

## Su Anda Guvenilir Amount'lar
- v17.02: kullanilan butun synergy hucreleri (50 effect, 269 hucre) ve butun milestone hucreleri (54 effect, 290 hucre) icin amount var; kullanilan hicbir hucrede `null` yok
- Bunlar yeni hesap (hicbir bonus yok) taban degerleridir. Oyunun metotlari ayrica hero combat style, ascension, mastery, harita perk'i ve yerlesim modifier'lari ekler; bunlar henuz modellenmedi (Proje 2-3 ve 5)
- Kullanilan bir hucrenin amount'u cozulemezse pipeline durur ve hicbir dosya yazmaz

## App'e Yansiyan Son Degisiklik
- (Tarihsel) `scripts/sync-game-data.mjs` artik `forensics/effect-values-combined.json` okuyordu; 2026-10-26'dan beri `scripts/pipeline/build-game-data.mjs` `GameIl amounts` ciktisini okuyor
- `src/data/game-data.json` icinde:
  - synergy kayitlarina `baseAmount`
  - milestone kayitlarina `baseAmount`
  alanlari eklendi
- `src/App.tsx` artik base amount biliniyorsa ekranda gosteriyor
- `src/lib/team-builder.ts` artik secimi sadece broad tag heuristikleriyle degil, `effectName` bazli alt-etki yogunlugu ile yapiyor
- Yeni model:
  - ayni `effectName` zincirlerini cok daha guclu odullendiriyor
  - ayni ust etki (`energy`, `gold`, `crit` gibi) icindeki diger alt yollari daha dusuk agirlikla destek kabul ediyor
  - synergy ve milestone `baseAmount` degerlerini effect-ici normalize ederek karsilastiriyor
  - 10 slot icindeki duplicate dagitimini, secilen alt etkiye en cok katkisi olan hero'lara kaydiriyor
- (Tarihsel) bilinmeyen effect'lerde `baseAmount = null` kaliyordu. 2026-10-26'dan beri kullanilan hucrelerde `null` yok: amount cozulemezse pipeline durur. Motorun `null` yolu (team-builder.ts) degistirilmedi ama yayinlanan veriyle bu yola girilmez

## Skor Motorunun Guncel Durumu
- `selectBestRecommendation()` artik her ust etki sinifi icinde tek bir alt-etki yolu secmeyi hedefliyor
- `energy` gibi siniflarda secim, artik `energyIncome_global`, `energyUltraAmount_global` gibi alt effect'lerin dogrudan kendi stack yogunluguna gore yapiliyor
- `scripts/pipeline/build-game-data.mjs` (eski adi `sync-game-data.mjs`) her synergy ve milestone icin ek metadata da uretiyor:
  - `effectToken`
  - `effectFamily`
- Bu metadata ile `team-builder` artik sadece ayni exact effect'i degil, ayni aile ve partner aileleri de taniyor
  - ornek: `gold-super chance/amount`
  - ornek: `crit chance/dmg` ve `super/ultra crit` zinciri
  - ornek: `skill power/duration` ile `skill cooldown`
  - ornek: `energy income` ile `energy super/ultra`
- `scoreTeamState()` toplam puani su kaynaklardan uretiyor:
  - aktif synergy'lerde ayni alt effect zinciri
  - ayni effect family
  - partner family eslesmeleri
  - secili ust etkiyi destekleyen diger synergy'ler
  - hero milestone'larinda ayni alt effect eslesmesi
  - hero'nun base stat ve skill cooldown/active time katkisi
- Cross-unit normalization icin ilk ROI katmani eklendi:
  - `familyRoiWeights` ile aile bazli karsilastirma agirliklari tanimlandi
  - synergy ve milestone amount'lari artik sadece kendi effect max'ina gore degil, aile ROI agirligina gore de normalize ediliyor
  - hero base fit tarafinda da `baseCost`, `baseDpsRatio`, `baseAttSpeed`, `baseCritChance`, `baseSkill...` alanlari percentile / log tabanli normalize ediliyor
- Bu duzeltme ozellikle ekonomik effect'lerdeki asiri skor sismesini temizledi
  - once `gold` secimlerinde milyon seviyesinde skorlar goruluyordu
  - su anda `gold`, `energy`, `skill`, `crit` aileleri daha yakin bir puan bandinda karsilastiriliyor
- Son mutabakat:
  - hesap motorunun ana referansi once `base model` olacak
  - yani hic ticket, dis upgrade veya account bonusu yokmus gibi ortak bir sifir profil ile hesap yapilacak
  - bunun ustune opsiyonel `account modifiers` katmani gelecek
  - boylece ileride ayni build icin hem `base recommendation` hem `my account recommendation` uretilebilecek
- Bu yapi icin kod iskeleti eklendi:
  - `src/lib/effect-models.ts`
  - `src/lib/types.ts` icine `AccountProfile` ve `AccountEffectModifiers` eklendi
- Ilk hedeflenen detayli model ailesi `energy`
  - `energyIncome`
  - `energySuperChance * energySuperAmount`
  - `energyUltraChance * energyUltraAmount`
  - hero-specific trigger / tag / reward etkileri
  - bu aile icin ortak bir `expected value` modeli kurulacak
- `energy` expected value modeli icin ilk kod katmani eklendi:
  - `src/lib/effect-models.ts`
  - `EnergyState`
  - `buildEnergyState()`
  - `getEnergyExpectedValue()`
- Bu ilk model su bilesenleri birlikte topluyor:
  - passive `energyIncome`
  - `defaultSuperChance + bonusSuperChance`
  - `defaultSuperAmount + bonusSuperAmount`
  - `defaultUltraChance + bonusUltraChance`
  - `defaultUltraAmount + bonusUltraAmount`
  - `powerMageEnergy`
  - sinirli hero skill hook katkisi
- Dikkat:
  - super / ultra icin kullanilan `default` tabanlar su an veri dagilimindan secilmis neutral varsayimlar
  - yani bu kisim henuz oyun runtime'inda birebir dogrulanmis sabitler degil
  - hero-specific trigger kismina artik skill metadata da baglandi:
    - `Arbalest / Energy Source`
    - `Captain / Energy Aura`
  - bu hook'lar artik:
    - `skillPowerBonusEffect`
    - `baseSkillActiveTime`
    - `baseSkillCooldownTime`
    uzerinden uptime-duyarli ara model kullaniyor
  - yine de bunlar halen nihai runtime formulu degil; daha cok placeholder ile oyun verisi arasindaki kopru katman
- Oyun tarafinda enerji modifier sistemi gercekten var:
  - `runeEnergyIncome`
  - `runeBonusEnergyAmt`
  - `runeUltraEnergyChance`
  - `rankProducerEnergy`
  - `rankSuperEnergyAmount`
  - `rankSuperEnergyChance`
  - bu da ileride `account modifiers` katmanini veriyle temellendirebilecegimizi dogruluyor
- `AccountEffectModifiers` enerji tarafinda daha gercek oyuna yakin isimlerle genisletildi:
  - `energyIncomeFlat`
  - `energyProducerFlat`
  - `energySuperChanceFlat`
  - `energySuperAmountFlat`
  - `energyUltraChanceFlat`
  - `energyUltraAmountFlat`
  - boylece ticket / rune / research kaynaklarini ileride dogrudan dogru kovaya mapleyebilecegiz
- Oncelik sirasi:
  - once `energy` dogrulamasi
  - sonra `dps`
  - sonra `exp`
  - not: `dps`, `crit` ile baglantili dusunulecek; `crit chance / crit dmg / super / ultra crit` zinciri ayri degil, ayni hasar modelinin parcasi olarak ele alinacak
- `team-builder` tarafinda `selectedEffect === energy` oldugunda bu model ek aile bonusu olarak toplama giriyor
- `energy` review/test turu icin aciklanabilirlik katmani eklendi:
  - `RecommendedBuild.familyBreakdown.energy`
  - UI'da `Energy Breakdown` karti
  - gorunen alanlar:
    - passive income
    - super chance / amount / expected value
    - ultra chance / amount / expected value
    - special
    - hero hook
    - total expected value
    - weighted bonus
    - hero hook contributor listesi
- `energy` hook aciklamasi artik tek toplama ek olarak hangi hero'nun ne kadar katkisi oldugunu da gosteriyor
  - boylece test turunda Arbalest / Captain gibi hook kaynaklari tek tek okunabilecek
- Not:
  - terminalde TS dosyalarini dogrudan `node --experimental-transform-types` ile probe ederken local `effect-models` import cozumu hata verebiliyor
  - fakat Vite/TS build'i temiz; bu sorun app runtime degil, sadece bu test yolunun resolver siniri
- Milestone katkisi artik tum milestone'lar acik varsayilmiyor
  - `src/App.tsx` icine ayri bir milestone secici eklendi
  - `src/lib/team-builder.ts` icinde milestone katkisi sadece `selectedMilestoneLevel` ve altindaki milestone'lar icin hesaplaniyor
  - milestone preview paneli de ayni sinira gore filtreleniyor
- Hala acik nokta:
  - farkli alt effect aileleri arasinda tam oyun-ekonomisi cevirmesi yok
  - yani `killGold` ile `goldUltraChance`, `skillPower` ile `damage`, `energyIncome` ile `energyUltraAmount` gibi farkli unit'ler henuz gercek runtime beklenen deger modeliyle birebir baglanmis degil
  - ilk ROI katmani sisme problemini buyuk olcude cozdu ama daha derin matematik hala acik
  - bu yuzden mevcut model, once subtype yogunlugu ve mevcut amount tablolarini kullanan guclu bir ara katman olarak dusunulmeli

## Yeni UI / Preset Mantigi
- Akis degisti:
  - bir effect secilince artik birden fazla alt yol listelenmiyor
  - program secili rank icinde effect'e en uygun tek ana yolu seciyor
  - sonra bunu `10 slot` preset'e tamamliyor
- `src/lib/team-builder.ts` artik:
  - `MAX_TEAM_SIZE = 10`
  - `selectBestRecommendation()` ile tum uygun alt yollari tarayip tek en iyi yolu seciyor
  - preset kalan slotlarini gerekirse duplicate hero ile dolduruyor
- `src/App.tsx` artik:
  - anlamsiz metrik kartlarini gostermiyor
  - tek bir "Secilen Yol" karti gosteriyor
  - 10 slot dagilimini `x2`, `x3` gibi duplicate bilgisiyle gosteriyor
  - skill adlarini kartlarda gostermiyor
- Not:
  - Skill verisi gorselde yok ama skor modelinde `baseSkillCooldownTime` ve `baseSkillActiveTime` uzerinden hesaba katiliyor

## Cozulen Enumlar
- `heroId` enum'unda 42 hero bulundu:
  - militia
  - viking
  - ninja
  - assassin
  - peacekeeper
  - samurai
  - paladin
  - gladiator
  - berserker
  - chieftan
  - champion
  - warlord
  - apprentice
  - druid
  - sorcerer
  - witch
  - wizard
  - elementalist
  - battlemage
  - spelldancer
  - skymage
  - warlock
  - templar
  - necromancer
  - scout
  - hunter
  - forester
  - archer
  - ranger
  - arbalest
  - sniper
  - rogue
  - ballista
  - crusader
  - captain
  - warden
  - praetorian
  - titan
  - sovereign
  - dicemaster
  - deadeye
  - veteran
- `combatStyle` enum'unda 29 stil bulundu:
  - balanced
  - attacker
  - longshot
  - skiller
  - goldFarmer
  - crowdControl
  - expFarmer
  - heavyHitter
  - kingSlayer
  - magus
  - synergizer
  - goldProducer
  - expProducer
  - economist
  - legionnaire
  - archmage
  - goldFactory
  - capitalist
  - commander
  - terminator
  - tycoon
  - expFactory
  - grandArcanist
  - industrialist
  - commerceBaron
  - annihilator
  - businessMagnate
  - grandMaster

## Cikarim
- Oyun icinde hero rank, milestone ve synergy hesaplari assembly tarafinda temsil ediliyor
- Bu da sheet disinda oyundan veri cekme ihtimalini gercekci hale getiriyor
- Save kaydindan guncel oyuncu hero rank/state verisi okunabilir hale geldi
- Hero master tablosunun onemli bolumu `data.unity3d` icindeki prefab objelerden okunabilir hale geldi
- Sonraki mantikli adim (tarihsel; yapildi):
  - `master-game-data.json` dosyasini web app veri modeline baglamak
  - Rank bazli "en iyi preset" hesap mantigini bu master veriye tasimak
  - combat style ve rank progression icin eksik/guvensiz alanlari ikinci kaynakla dogrulamak

## Urun Hipotezi
Oyuncularin asil ihtiyaci sadece hero listesi gormek degil. Rank'a gore erisilebilir, mantikli ve aciklanabilir takim kombinasyonlarini hizla bulmak.

## Hedef Kullanim Senaryolari
- Oyuncu rank'ini secer ve o rank icin uygun build onerileri gorur
- Oyuncu elindeki hero'lari isaretler ve kurulabilir takimlar filtrelenir
- Oyuncu belirli hedef secer:
  - daha hizli farm
  - daha yuksek damage
  - daha guvenli ilerleme
  - economy odakli build
  - skill odakli build
- Oyuncu onerilen takimin hangi synergy bonuslarini actigini gorur

## Degerlendirilen Urun Alternatifleri
### 1. Web tabanli takim kurucu
En guclu aday. Hizli gelistirilir, paylasmasi kolaydir, oyun modlama gerektirmez.

### 2. Masaustu uygulamasi
Mumkun ama erken asama icin gereksiz maliyetli. Sonradan `Tauri` ile dusunulebilir.

### 3. Oyun ici overlay veya mod
En zor secenek. Veri erisimi ve bakim maliyeti yuksek. Ilk asama icin onerilmiyor.

## Teknik Yon Karari
- Ilk tercih: `TypeScript + React + Vite`
- Neden:
  - veri yogun UI icin uygun
  - filtreleme ve build karsilastirma ekranlari icin guclu
  - hizli prototip alinir
  - ileride skor algoritmasi eklemek kolay olur

## Kurulan Iskelet
- Koke `React + TypeScript + Vite` projesi kuruldu
- `src/data` altina ornek hero ve synergy JSON dosyalari eklendi
- `src/lib` altina ilk tipler ve hesaplama yardimcilari eklendi
- Ilk landing ekraninda urun yonu, rank preview ve klasor yapisi gosteriliyor
- Uretim build'i basarili sekilde alindi

## Eski Veri Modeli (CSV donemi, tarihsel)
- Not: `heroes.json`, `synergies.json`, CSV importer ve `csv/` 2026-10-26'da kaldirildi; veri artik `src/data/game-data.json`
- `heroes.json` CSV importer ile uretiliyordu
- Her hero icin milestone kayitlari eklendi
- `synergies.json` artik CSV importer ile uretiliyor
- `synergies.json` icinde su alanlar var:
  - `family`
  - `tier`
  - `name`
  - `requiredRank`
  - `category`
  - `stat`
  - `scope`
  - `amount`
  - `heroes`
- Rank modeli artik sayisal esik uzerinden calisiyor
- Ornek UI rank secenekleri:
  - `1`
  - `15`
  - `50`
  - `100`
  - `150`
  - `250`
  - `500`
  - `750`
  - `1000`
- Gecici varsayim:
  - Tier 1 -> Rank 1
  - Tier 2 -> Rank 15
  - Tier 3 -> Rank 50
  - Tier 4 -> Rank 100
  - Tier 5 -> Rank 150
  - Tier 6 -> Rank 250
  - Tier 7 -> Rank 500
  - Tier 8 -> Rank 750
  - Tier 9 -> Rank 1000
- Bu tier-rank eslemesi dogrudan csv'de verilmedigi icin urun mantigi icin gecici olarak tanimlandi

## Guncel UI Durumu
- Akis (2026-10-28'den beri, takim motoru): Hedef -> Harita -> Hesap -> Rank ve seviye -> Farm dalgasi
  - Hedef: Hasar, Altin, Enerji, EXP
  - Harita: oyunun 7 haritasi (resimleriyle secilir)
  - Hesap: save yukluyse "Hesabimla" anahtari (acik baslar; save'in hero'lari, rank ve seviyeleri, yalniz sahip olunan hero'lar); save yoksa upgrade rehberine "Save yukle" baglantisi
  - Rank: parcali kaydirici (duraklar synergy kademeleri 1, 15, 50, 100, 150, 250, 500, 1000, 1500 ve 5000) + sayi kutusu; hero seviyesi ayri bir secim. Yalniz yeni hesapla (save yokken ya da anahtar kapaliyken)
  - Farm dalgasi: sayi kutusu; varsayilan save'deki su anki dalga, yoksa 1000
- Arama: her ayar degisikliginden sonra hizli arama (4 sn; cevap degisiklikten sonra 5 sn icinde), "Derin ara" dugmesiyle derin arama (30 sn); arayuz kilitlenmez, hesap worker'larda
- Ilk acilis: Enerji, Island Hideout, rank 250, hero seviyesi 2500
- Sonuc: 10 heroluk takim haritanin gercek resminin uzerinde, haritanin gercek hero yerlerinde; her hero'da combat style, Skill Support ve menzil ayari; takim seridi; sahibiyle synergy kartlari; YieldCard (dalga basina verim, simulasyon araligi, formul degeri, farm dalgasini gecer / gecemez, hicbir takim gecemiyorsa "bu, gecmeye en yakin olani", "bu dalgaya ulasan takim yok", hizli cevap gecen takim bulamadiysa "Derin ara"ya yonlendiren satir); CompareCard (save varsa: en iyi preset'in vs onerimiz, ayni hero seviyeleriyle); FactorCards ("neden bu takim"); durustluk satiri ("sayilar oyunun formullerinden ve bir simulasyondan geliyor; oyunda denemek en iyisi")
- Eski motorun secimi artik ekranda gosterilmiyor (yalniz aramanin baslangic noktalarindan biri)
- Miktarlar oyunun kendi metin bicimiyle yazilir: 27 effect token'i `%`, 7'si duz sayi (`src/components/effect-text.ts`). Effect adlari TR'de cevrilir; hero ve harita adlari Ingilizce kalir
- Dil: `src/i18n.ts` (TR / EN), tarayici diline gore acilir, ustteki dugmeyle degisir
- Ikinci ekran: Upgrade rehberi (`#upgrades`, `src/components/advisor/`); ustteki "Takim kurucu | Upgrade rehberi" anahtariyla degisir, secili ekran URL hash'inde (`#team` / `#upgrades`). Save yapistirilinca durum, seni tutan sey, para birimi basina alim listeleri (1 saat / 1 gun), sonraki hedefler ve modellenmeyenler gosterilir

## Gecici Skor Formulu
- Bu prototipte "en iyi" sonuc su bilesenlerle hesaplaniyor:
  - sinerjinin ham bonus gucu
  - global veya personal olmasi
  - kategori agirligi
  - ayni aile veya kategori icindeki destek sinerjileri
  - takimdaki hero milestone sayisi
- Bu formulu gercek oyun verisi ve senin geri bildiriminle ayarlayacagiz

## Ilk Surumde Olmasi Faydali Ozellikler
- Rank secimi
- Hero secimi
- Synergy goruntuleme
- Onerilen takim listesi
- Alternatif takim kartlari
- Bonus ozeti
- Build aciklamasi

## Sonraki Asamalarda Eklenebilir
- Build puanlama algoritmasi
- Kaydet / paylas
- Meta presetleri
- Patch veya veri surumleme
- Turkce / Ingilizce dil destegi

## Acik Sorular
- Rank sistemi oyunda tam olarak nasil katmanlaniyor, ayrica dogrulanmali
- Team slot sayisi ve zorunlu kurallar netlestirilmeli
- Sheet'te rank'a ozel baska sekmeler var mi, ikinci tur incelemede cikarilmali
- Build oneri mantigi sabit kuralli mi olacak, yoksa skor tabanli mi olacak
- Hero rollerini dogrudan oyundan mi alacagiz, yoksa manuel mi etiketleyecegiz
- "Takim" icin slot limiti kac olacak, build onerisi buna gore daraltilmali
- Milestone etkileri oyundaki gercek breakpoints ile birebir eslenmeli

## Degisiklik Gunlugu

> Not: 2026-03 kayitlari tarihseldir; adi gecen scriptlerin cogu 2026-10-26'da kaldirildi veya degisti (bkz. o gunun kaydi).

### 2026-03-24
- Ilk urun yonu belirlendi
- Web tabanli yardimci arac yaklasimi secildi
- Baslangic stack onerisi `TypeScript + React + Vite` olarak kaydedildi
- Proje dokumantasyonu olusturuldu
- Web app iskeleti kuruldu
- Ornek veri modeli ve temel UI iskeleti eklendi
- Sheet'ten gorulen kayitlarla veri seti genisletildi
- Rank secimi ve hero secimi ile calisan ilk synergy prototipi eklendi
- UI synergy-first mantiga cevrildi
- Sayisal rank filtresi ve milestone odakli build sonucu eklendi
- Rank listesi erkene cekildi ve etki tabanli filtre eklendi
- CSV importer eklendi ve 42 hero / 672 synergy kaydi uygulamaya baglandi
- Assembly inspector eklendi ve oyundaki `HeroData` / `HeroManager` / `DataManager` veri izleri kaydedildi
- `heroId` ve `combatStyle` enum'lari cozuldu
- `HeroData` JSON serialize/deserliaze mantigi tespit edildi
- Registry export icinden base64 + gzip save verisi decode edildi
- `NewUserData.decoded.json` uretildi ve top-level save yapisi ayiklandi
- `save:heroes` extractor'u eklendi ve okunabilir hero/preset ozeti uretildi
- `data.unity3d` asset'i UnityPy ile acildi
- `Hero`, `HeroData` ve `HeroManager` master verileri asset icinden parse edildi
- `GAONBCBNHEF` upgrade enum'u isimleriyle cozuldu
- `master-game-data.json` uretildi
### 2026-03-25
- `effect-values-parsed.json` ve `effect-values-combined.json` app veri akisinin ana amount kaynagi haline getirildi
- Oyunda kullanilan tum synergy effect isimleri ve tum milestone effect isimleri icin amount coverage tamamlandi
- `team-builder` motoru subtype-aware olarak yeniden yazildi
- Secim mantigi, ayni alt effect zincirlerini one cikaracak sekilde sertlestirildi
- 10 slot preset duplicate dagitimi, hedef alt effect'e gore agirliklandirildi
- Milestone secici eklendi; artik rank ve milestone progress ayri ayri modelleniyor
- `effectToken` / `effectFamily` metadata'si veri setine eklendi
- `team-builder` ayni aile ve partner aile desteklerini de puanlamaya basladi
- Family ROI ve hero stat normalization katmani eklendi
- `base profile + account modifiers` mimarisi belgelere ve kod iskeletine islendi
- `energy` ailesi icin ilk expected-value modeli koda baglandi
- `energy` breakdown / aciklanabilirlik katmani eklendi; sonraki durak oyun ici review/test
- 2026-03-28 energy smoke-test notlari:
  - Rank `100` / Milestone `500`:
    - secilen yol `Energy Income (global)` (`Ninja + Praetorian`)
    - fallback amount duzeltmesinden sonra `baseAmount = 2` gorunuyor
    - `Energy Breakdown` artik `Income 8` uretip sifir yerine anlamli davraniyor
  - Rank `250` / Milestone `2500`:
    - secilen yol `Energy Income (global)` (`Battlemage + Deadeye + Forester`)
    - toplam EV `42.63`
  - Rank `500` / Milestone `2500`:
    - secilen yol `Energy Super Chance (global)` (`Chieftain + Ninja + Veteran`)
    - toplam EV `52.13`
    - bu, modelin artik her durumda sadece `energyIncome` secmedigini gosteriyor
  - Rank `1000` / Milestone `5000`:
    - secilen yol tekrar `Energy Income (global)` tabanina donuyor
    - toplam EV `96.66`
  - Rank `1500` / Milestone `7500`:
    - secilen yol `Energy Income (global)` tabaninda kaliyor
    - fakat super / ultra katkilari cok buyudugu icin toplam EV `158.33`
  - Tarayici console tarafinda kritik runtime hata yok; gorulen tek hata `favicon.ico 404`
- Duplicate / multi-copy mantigi guncellendi:
  - motor artik sadece `unique hero seti` ile degil, `preset slot count` ile calisiyor
  - yani `Arbalest x2`, `Warlock x2` gibi duplicate yerlesimler artik hesapta gercekten var
  - synergy aktivasyonu artik multiset mantigi ile olculuyor:
    - her synergy icin gereken hero multiplicity sayiliyor
    - preset'teki kopya sayisina gore bir synergy'nin kac kez kurulabildigi hesaplanabiliyor
  - bu yuzden duplicate hero artik sadece slot doldurma degil, dogrudan skor ve aktif synergy stack hesabinin parcasi
- UI tarafinda da yansima var:
  - `10 slot dagilimi` zaten `x2`, `x3` gosteriyor
  - `Bu preset ile aktif olan yollar` kartlari artik stack count gosterebilecek altyapiya sahip
  - not: veri setinde duplicate gerektiren bazi gercek tarifler var
    - `Titan + Warlock + Warlock + Warlord`
    - `Scout + Sniper + Templar + Templar`
    - `Crusader + Crusader + Crusader + Sovereign`
- Rank 250 Energy screenshot preset'i artik kalici test case:
  - `analysis/energy-test-cases.json`
  - ilk case:
    - `Ballista x3`
    - `Berserker x3`
    - `Gladiator x1`
    - `Witch x1`
    - `Hunter x1`
    - `Druid x1`
- Bu case'i okumak icin compare script eklendi (2026-10-26'da kaldirildi: motoru cagirmiyordu, sabit preset'in synergy'lerini listeliyordu; yerine `scripts/compare-recommendations.mjs` / `npm run analysis:compare`):
  - `scripts/compare-preset.mjs`
  - npm komutu:
    - `npm run analysis:compare-preset`
- Combat style durumu:
  - master/prefab extract tarafinda `combatStyle` alanlari hala guvenilir degil; orada tum herolar `balanced` gorunuyor
  - save/runtime tarafinda ise gercek style degerleri mevcut
  - yani combat style'i modele eklemek icin prefab degil, runtime veya UI-level mapping gerekecek
  - assembly izlerinde style aggregate alanlari goruluyor:
    - `combatStyleDamageAll`
    - `combatStyleAttSpeedAll`
    - `combatStyleEnergyIncomeAll`
    - `combatStyleEnergyIncomePctAll`
    - `combatStyleSkillPowerAll`
    - `combatStyleSkillCooldownAll`
    - `combatStyleSynergyAll`
    - vb.
  - bu da style etkilerinin oyunda gercekten toplam istatistik kattigini dogruluyor
- Rank `250` / `Energy` / Milestone `2500` / Hero Rank Cap `250` preset karsilastirmasi:
  - motorun secimi:
    - `Gladiator x1`
    - `Berserker x1`
    - `Ballista x1`
    - `Ranger x1`
    - `Wizard x1`
    - `Witch x2`
    - `Druid x2`
    - `Hunter x1`
  - screenshot preset:
    - `Ballista x3`
    - `Berserker x3`
    - `Gladiator x1`
    - `Witch x1`
    - `Hunter x1`
    - `Druid x1`
  - ayni skor modeli altinda motorun preset'i su an daha yuksek cikiyor:
    - total score: `694.82` vs `482.28`
    - energy EV: `9.85` vs `8.35`
    - active energy stack: `5` vs `3`
  - buna ragmen bu sonucu `nihai dogru` kabul etmek erken:
    - screenshot'taki style etiketlerinde `commander` gorunuyor; gercek unlock tablosuna gore `commander = 300`, yani `Hero Rank Cap 250` varsayimi ile birebir uyumsuzluk var
    - ayrisma artik veri eksiginden cok skor modelinde:
      - duplicate opportunity cost
      - duplicate diminishing returns
      - style katkilarinin gercek oyun ROI'si
      - hero-specific energy akis/tetik modelleri

### 2026-10-26 / 2026-10-27 (Proje 1: acik kaynaga hazirlik + veri hatti v17.02)
- Kapsam: repoyu public'e guvenli hale getirmek ve veri hattini oyunun v17.02 surumune tasimak. Urun 6 projeye bolundu (bkz. roadmap.md); bu Proje 1.
- v17.02 bulgulari (oyun 16-26 Ekim 2026'da v17.0 -> v17.02'ye guncellendi):
  - Unity `2022.3.62f2` -> `6000.3.27f1`
  - Obfuscation tersine dondu: enum adlari artik okunur (`HeroUpgrade`, `HeroId`, `CombatStyle`), sinif ve metot adlari 1-3 harf (`Hero`=`cl`, `HeroData`=`cp`, `HeroManager`=`cq`, `DataManager`=`bt`; amount metotlari `ci` sinifinda). Serialize alan adlari korunmus; pipeline bu yuzden sinif bulmayi alan imzasiyla yapiyor
  - Obfuscator sahte metot klonlari uretiyor (ayni imza, rastgele sabitler). Gercek synergy amount metodu `ci::bcq`, gercek milestone amount metodu `ci::bco`; klonlarin cagri noktasi yok. Pipeline "cagri noktasi olan tek aday"i secer, sifir ya da birden fazlaysa hata verir
  - `HeroManager.synergyRequiredRanks` artik serialize ediliyor (eskiden IL'den cikarilirdi), ama slot basina degil tier basina bir rank tutan 9 elemanli bir liste; synergy cell'leri `rankReq` tasiyor, slot rank'lari bu `rankReq`'ten okunup tier listesiyle capraz kontrol ediliyor
  - Ascension: `ascSynergyBonus` / `ascMilestoneBonus` alanlari amount metotlarinin girdisi (modellenmedi; Proje 2-3)
  - Save formati degisti: rank verisi `listHeroDataActive`'den `listHeroDataPrefabs`'e tasindi (Proje 2'nin konusu; `save:*` scriptleri henuz uyarlanmadi)
  - Degismeyenler: 42 hero'nun statlari, 638 synergy, milestone listeleri ve 17 seviye, synergy slot rank'lari, combat style unlock rank'lari (28 cell; 29. enum uyesi `zzOld_economist` cell'siz), `HeroUpgrade` / `HeroId` / `CombatStyle` enum degerleri
- Eski extractor hatalari (ham IL'den elle dogrulandi) ve duzeltmesi:
  - `parse-effect-values.mjs` `parseImmediate`: `ldc.i4.0` ... `ldc.i4.8` gibi operand'siz kisa opcode'larda sayiyi opcode isminden okuyup "i4"teki 4'u aliyordu. Effect ID 0-8, slot 0-8 ve kucuk degerler bozuluyordu (ornek: milestone `killExp_global` gercekte `0:1, 1:2, 2:3, 3:4, ...`; parser `{0:4, 4:4, ...}` uretiyordu)
  - Ayni parser'da aralik dallari (`bgt`/`ble` + deger) kesin eslesmeyle belirlenmis slotlarin ustune yaziyordu; IL'de ilk eslesen dal doner (ornek: synergy `attSpeed_global` gercekte `1:3, 2:6, 3:10, 4:15, 5:22, ...`)
  - `ExtractEffectValuesTmp` (C# emulator): `ldc.i4.s` sabiti kutulanmis `sbyte` geliyordu ve `int` ile karsilastirma hep false oluyordu; 9 ve ustu effect ID / slot hic eslesmiyordu (ornek: synergy `damage_personal` slot 9-16 gercekte `400, 450, 500, 600, 700, 800, 1000, 1250`)
  - `sync-game-data.mjs` `getClosestKnownValue`: eksik slotlari komsu slotun degeriyle sessizce dolduruyordu (uygulama `damage_personal` 9-16'yi 350 gosteriyordu); "uydurma" kuralina aykiriydi
  - `extract-master-data.py` DLL'leri canli oyun klasorunden, asset'i eski `forensics/` kopyasindan okuyordu: iki build karisiyordu
  - Amount metotlari yalniz (effect, slot)'a bagli degil: combat style, ascension, mastery, harita perk'leri, yerlesim vb. okuyorlar (v17.02'de synergy: `combatStyle`, `ascSynergyBonus`, `masterySynergy12Bonus`/`34Bonus`, `fontStyleChallengeCompleted`, `onMapNum`, `map1/2Perks_equipped`, `placementNum`; milestone: `combatStyle`, `ascMilestoneBonus`, `placementNum`)
  - Duzeltme: `tools/GameIl` (C#, net8.0, Mono.Cecil) IL yorumlayicisi. Amount metodu IL'de somut olarak calistirilir (sabitler, ldarg/ldloc/stloc, karsilastirma ve dallar gercek semantikle; ilk donen deger sonuc); ayni derlemedeki yardimcilar da yorumlanir. Derleme disi cagrilar ve oyun durumu alanlari `pipeline/neutral-context.json` tablosundan gelir ("yeni hesap, bonus yok"); tabloda olmayan alan/cagri ya da desteklenmeyen opcode hata verir. Elle dogrulanmis ornekler `analysis/effect-amount-golden.json` icinde (iki build icin)
- Yeni veri hatti (`npm run game:sync`): oyunu bul (`IDLEHERO_GAME_DIR` ya da Steam kutuphaneleri, app id `2897580`) -> `forensics/snapshots/<buildGuid>/` altina SHA-256 dogrulamali kopya -> `GameIl index` -> `extract-master-data.py` -> `GameIl amounts` -> build + dogrulama (`pipeline/expectations.json`) + diff raporu (`forensics/reports/game-data-diff-<buildGuid>.md`) -> atomik yazma. Herhangi bir adim basarisizsa `src/data/game-data.json` degismez. Kullanilan bir hucrenin amount'u cozulemezse pipeline durur (komsu slottan doldurma yok)
- Diger komutlar: `npm run game:sync:legacy` (Mart 2026 build'i, duzeltilmis extractor ile -> `forensics/baselines/game-data.B.json`), `npm run analysis:compare` (motoru gercekten calistirip iki veri setini 120 senaryoda karsilastirir), `npm test` (`node --test`), `npm run check:public`
- Veri setleri: A = bugune kadar yayinlanan veri (eski build, hatali extractor); B = eski build, duzeltilmis extractor; C = v17.02, duzeltilmis extractor (`src/data/game-data.json`)
- A -> B raporu (`forensics/reports/A-to-B.md`, extractor hatalarinin etkisi):
  - 514 amount kaydi degisti (191 synergy + 323 milestone; 202 farkli hucre, 65 effect)
  - 120 senaryodan 117'sinde oneri degisti (98'inde secilen yol/preset degisti, 19'unda ayni preset, skor degisti)
  - energy test vakasi (`rank250-energy-screenshot-assumed`): 482.28 -> 463.75
  - Ornekler: synergy `damage_global` slot 9-15 eskiden hep 150 (yanlis dolgu), dogrusu 175, 200, 250, 275, 300, 350, 400; synergy `killGold_global` slot 1 150 -> 10; milestone `damage_global` 27 -> 30, 36, 42, 50, 75, 100, 150; Rank 1 / dps / milestone 500: `skillPower_personal::captain+necromancer+warlord` (837.55) -> `damage_personal::assassin+ninja` (749.04); Rank 250 / dps / milestone 500: `damage_personal::chieftan+druid` (1864.77) -> `damage_global::deadeye+viking` (1367.05); Rank 1 / exp / milestone 500 skoru 971.51 -> 346.40
- B -> C raporu (`forensics/reports/B-to-C.md`, oyunun v17.02 denge degisiklikleri):
  - 80 amount kaydi degisti (25 synergy + 55 milestone; 23 farkli hucre); yalniz 4 effect: synergy `skillPower_personal`, synergy `skillDuration_personal`, milestone `skillPower_personal`, milestone `killExp_global`. Hero ya da synergy eklenmedi/cikmadi
  - 120 senaryodan 95'inde sonuc degisti (22'sinde secilen yol/preset degisti, 73'unde yalniz skor degisti)
  - energy test vakasi: 463.75 -> 463.75 (degismedi)
  - Ornekler: synergy `skillPower_personal` slot 1: 1 -> 2, slot 2: 2 -> 3, slot 3: 3 -> 5, slot 4: 5 -> 6, slot 5: 7 -> 8, slot 6/7/9: 10 -> 12 (slot 13-16 ayni); milestone `killExp_global` index 3: 4 -> 5, 4: 5 -> 8, 5: 6 -> 12, 6: 8 -> 15; Rank 1 / dps / milestone 500: `damage_personal::assassin+ninja` -> `skillPower_personal::peacekeeper+ranger`; Rank 250 / skill: `skillDuration_personal::titan+veteran` 895.64 -> 908.57
  - Onceki on sinyal ("synergy `skillPower_personal` slot 1-12: 10 -> 12") eski parser'in urunuydu; dogru okuma yukaridaki gibi (slot 1 = 2, slot 7 = 12)
- Oneri motorunun agirliklarina dokunulmadi; raporlardaki skor/oneri degisimleri yalniz veri duzeltmesinden ve v17.02 degisikliklerinden geliyor. Agirlik ayari energy testiyle birlikte yapilacak
- Repodan cikarilanlar: `scripts/generate-data.mjs`, `src/data/heroes.json`, `src/data/synergies.json`, `parse-effect-values.mjs`, `combine-effect-values.mjs`, `sync-game-data.mjs`, `compare-preset.mjs` (silindi); `csv/`, `analysis/` altindaki IL/decompile dokumleri ve `*Tmp` araclari, `tools/GameDataInspector` (yerelde `forensics/legacy/` altina tasindi). Koddaki elle yazilmis combat style unlock tablosu kalkti (`game-data.json` > `combatStyleUnlockRanks`). `game-data.json` icindeki yerel yol (`source.asset`) yerine build kimligi (`source`) var
- Acik kaynak hazirligi: `LICENSE` (MIT; telif sahibi `suspiria`), `NOTICE` (oyun turevi veri ve gorseller MIT disi, Swell Games'e ait), `README.md` / `README.tr.md`, `.gitignore` guvenlik agi, `.gitattributes` (pipeline ve analysis JSON'lari LF), `npm run check:public` (+ `.public-check-allow`, yerel `forensics/public-check.local.txt`)
- Acik noktalar: amount'lar yeni hesap taban degerleri (hero/hesap/harita/yerlesim modifier'lari modellenmedi); save okuma katmani v17.02 formatina uyarlanmadi; repo su an private (`IdleHeroTD-Help`)

### 2026-10-27 (ilk commit oncesi temizlik)
- `npm run check:public` sertlestirildi:
  - yeni `secret-assignment` kurali: kimlik bilgisi benzeri bir anahtara (`session_token`, `access_token`, `refresh_token`, `player_id`, `player_name`, `cloud_userid`, `InstallationId`, `api_key`, `apikey`, `secret`; buyuk/kucuk harf duyarsiz) en az 4 karakterlik bir deger atanmasini yakalar (`key = value`, `key: value`, `"key": "value"`, `key=value`, `'key': 'value'`); duz metin, bos deger ve tek basina anahtar adi bulgu degil
  - `.public-check-allow` artik icerige bagli: `path<TAB>rule<TAB>sha256<TAB>reason`; sha256 satir kurallarinda bulgunun gectigi satirin, dosya kurallarinda (`forbidden-file`, `image-outside-assets`) dosyanin tamaminin SHA-256'si. Bulgu yalniz path, rule ve hash ucu birden tutarsa bastirilir; yeni ya da degisen satir yeniden raporlanir. Script her bulguyla birlikte hash'i yazar (eslesen metni yazmaz). Eski 3 sutunlu satir hata verir (exit 2). Liste su an bos
- `GameIl amounts`: `amounts.json` icinde `dependencyNotes` yaninda `"dependenciesComplete": false`; listelerde olmayan bir girdi "etkisiz" diye okunmamali (iki ya da daha fazla kapinin ayni anda acik olmasini gerektiren girdiler tek girdili probe'larla gorunmez)
- `LICENSE` telif sahibi `suspiria`; README'lere ve NOTICE'a `src/data/combat-style-priors.json` notu: tek bir oyuncunun oyun ici preset'lerinden turetilmis sezgisel veri, dogrulanmis oyun dengesi verisi degil
- Kurulu oyuna karsi istege bagli testler (2026-10-27, `IDLEHERO_REAL_TESTS=1`, `tests/snapshot.real.test.mjs` + `tests/game-sync.test.mjs`): 15 test, 15 gecti, 0 basarisiz, 0 atlandi (iki gercek kurulum testi de calisti: kurulu oyunun dogrulanmis snapshot'i ve bosluk iceren kurulum yoluyla tam `game:sync` calismasi)

### 2026-10-27 (Proje 5a: gorsel takim kurucu)
- Kapsam: harita verisi + yerlesim + oyun gorselleri + yeni arayuz. Takim artik oyunun gercek harita resminin uzerinde, haritanin gercek hero yerlerinde gosteriliyor. Oneri motoruna (`team-builder.ts`, `effect-models.ts`) dokunulmadi
- Veri hatti (`npm run game:sync` ayni calismada):
  - `scripts/extract-map-assets.py`: snapshot'tan hero portreleri (head / full) ve menzilleri, 7 harita resmi, stat ikonlari, harita basina 10 kule yeri, dusman yollari ve Ingilizce harita adlari; hepsi serialize edilmis referanslar uzerinden okunur, belirsizlik hata verir (tahmin yok). Yardimcilar: `scene_math.py` (transform zinciri), `map_calibration.py` (resimdeki sari yer isaretlerini bulur, sahne konumundan resim pikseline donusumu bunlara fit eder), `hero_range.py` (oyunun menzil formulunden bonussuz hero menzili), `map_names.py` (yerellestirme tablolari)
  - `scripts/pipeline/build-map-data.mjs` ham ciktiyi `src/data/map-data.json` haline getirir ve dogrular (7 harita, harita basina 10 yer, 42 hero resmi; sayilar `pipeline/expectations.json` icinde: `mapCount`, `placementsPerMap`, `heroArtCount`); `scripts/pipeline/publish.mjs` veri dosyalarini ve `public/game-assets/` klasorunu birlikte degistirir, bir adim basarisizsa eskileri geri koyar
  - Resimler yalniz `public/game-assets/` altinda (webp, toplam yaklasik 1.8 MB); oyun turevidir, MIT disindadir (NOTICE)
- Yerlesim (`src/lib/placement.ts`): her hero kopyasi, menzilinin dusman yollarinin ne kadarini kapsadigina gore 10 yerden birine yerlestirilir; hedef turu agirligi belirler (hasar hedeflerinde yer onemli, ekonomi hedeflerinde synergy uyesinin yeri daha az onemli). `src/lib/team-view.ts` motor sonucunu ekranin cizecegi sekle cevirir (pinler, takim seridi, synergy kartlari); ikisi de saf fonksiyon
- Arayuz: `src/App.tsx` + `src/components/` (GoalPicker, MapPicker, RankPicker, RankSlider, RankNumber, MapStage, Board, TeamStrip, SynergyCards, HeroDetail, LangToggle, ErrorBoundary; `useSelection`, `useTeamView`). Saf yardimcilar: `format.ts`, `effect-text.ts`, `rank-scale.ts`, `assets.ts`. Stiller `src/styles.css` (giris) + `src/styles/*.css`; metinler `src/i18n.ts`. Bir hata ekrani bosaltmasin diye takim ekrani `ErrorBoundary` icinde; ustteki marka ikonu duz bir `img` (hata firlatamaz)
- Gorsel dogrulama (yerel Edge, ekran goruntuleri `forensics/screenshots/team-builder-1440.png` ve `team-builder-390.png`): pinler harita yerlerinde, birbirine binmiyor, hepsi sahnenin icinde; 390 px'te yatay tasma yok (`scrollWidth` 390, her eleman gorunum alaninin icinde); konsolda hata yok
- Testler: `npm test` 426 test, 424 gecti, 0 basarisiz, 2 atlandi (kurulu oyun testleri); yeni testler harita verisi, resim cikarma, kalibrasyon, hero menzili, yerlesim, rank olcegi, takim gorunumu ve arayuz bicimlerini kapsar
- Sonradan eklenenler: yeni build inceleme adimlarina hero menzil formulunun elle yeniden kontrolu eklendi (`hero_range.py` icindeki `BASE_RANGE` ve `RARITY_RANGE_STEP`, README ve README.tr); harita cikarici oyunda listesinde olmayan bir harita bulursa hata verir (`require_known_maps`); harita asamasi ya da sonrasi basarisiz olursa `game:sync` fark raporunu hatalarla yeniden yazar; `tests/validate.test.mjs` yayinlanan `map-data.json` ve resimlerini oyun dosyasi olmadan dogrular; hero kafa resmi yuklenmezse silueta doner; rank kutusuna yazilan deger Enter ya da blur'da uygulanir (oklarla adim hemen uygulanir)
- Acik noktalar (roadmap.md > Acik Noktalar): oyun Energy Super / Ultra Amount'u yuzde yaziyor ama `effect-models.ts` duz enerji sayiyor; bazi etiketler oyunun ifadesinden farkli; Vite chunk uyarisi; harita bonuslari ve perk'leri modellenmedi
- Siradaki: Proje 2 (save / hesap durumu), Proje 3 (ekonomi formulleri), Proje 4 (upgrade rehberi)

### 2026-10-27 (Proje 2-4 (upgrade rehberi v1) tamamlandi)
- Kapsam: oyuncunun save'ini tarayicida okuyup "seni ne tutuyor, simdi ne almalisin" diyen ikinci ekran (`#upgrades`). Oneri motoruna (`team-builder.ts`, `effect-models.ts`) dokunulmadi. Save yalnizca tarayicida cozulur; hicbir yere gonderilmez, hicbir yerde saklanmaz
- Katmanlar:
  - Save (`src/lib/save/`): Base64 -> gzip -> JSON; girdi yapistirma, `.txt` ya da `.reg` (yalniz `NewUserData_h<rakamlar>` degeri okunur). Kisisel alanlar (oyuncu adi, cihaz kimligi, hesap durumu alanlari, hesap olusturma tarihi) ve oyuncunun yazdigi preset adlari cozumden hemen sonra atilir. Hata mesajlari save metni tasimaz. ACTk Obscured ve BigDouble degerleri okunur; modelin okudugu bir alan yoksa acik hata. v17 oncesi save icin "oyunu guncelle" mesaji. `npm run save:decode` ayni kodla v17 save'ini `forensics/NewUserData.v17.json`'a yaziyor (registry salt okunur ya da verilen `.reg` / `.txt`)
  - Veri hatti: `game:sync` ayni calismada `src/data/upgrade-data.json`'u (9 agac, 330 hucre) ve para birimi ikonlarini da yaziyor; sinif rolleri alan imzasiyla bulunuyor (alan tipi ve yasak alan eslesmesi eklendi); hucre sayilari `pipeline/expectations.json` > `upgradeCellCounts`; model baska bir build'e aitse upgrade verisi reddedilir
  - Model (`pipeline/upgrade-model.json`): 60 upgrade, 9 agac, formuller, agac basina maliyet sabitleri, `paramInputs` (rune seviyeleri gibi satin alinmayan girdiler), rehberin onermedigi upgrade'ler icin `outOfScope` kapisi, `notModelled`. Her kayitta IL kaniti (`sinif::metot` + IL offset); IL'e dayali testler dokumleri yeniden okur (`forensics/research/` yoksa atlanir)
  - Ekonomi (`src/lib/economy/`): dusman HP'si ve maliyetler oyunun formulleriyle, log10 uzerinden (altin 1e155, HP 1e300+). Gercek save'de dusman HP'si 1.4e-14 log10 icinde yeniden uretildi, 60 hucrenin maliyeti cozulmus koddan en cok 5.2e-8 log10 sapiyor. Her alimin degeri tek olcuyle: kazanilan dalga, oyuncunun en iyi dalgada hasar sinirinda oldugu varsayimiyla (+22% hasar ~ +10 dalga, x2 ~ +35, x10 ~ +117, dalga >= 3000)
  - Oneri (`src/lib/advisor*`): para birimi basina acgozlu alim plani (dalga / maliyet sirali, satirlar upgrade basina toplanir), butce = bakiye + saatlik oran x 1 saat ya da 1 gun (oran save'de yoksa yalniz bakiye; gercek save'de yalniz enerjinin orani var), seni tutan sey karti, sonraki hedefler (en iyi dalga +100 ve sonraki 1000), modellenmeyenler ve varsayimlar
  - Arayuz (`src/components/advisor/`): `SaveImport` (uc adim, kopyalanabilir PowerShell satiri, yapistirma kutusu), `StatusRow`, `BottleneckCard`, `BuyList`, `NextGoal`, `NotModelled`; TR / EN; ekran goruntuleri `forensics/screenshots/upgrades-*.png` (1440 ve 390 px; 390 px'te yatay tasma yok)
- Kapsam: rehber bazi upgrade'leri hic onermez (Research, Prestige ve Weekly hasar ve altin upgrade'lerinin bir kismi ve butun gem upgrade'leri; modelde `outOfScope` kapisi), bu yuzden gem listesi yok; sayfa bunlari "Hesaba katilmayanlar" altinda listeler. Kilidi belirsiz upgrade de onerilmez
- Enerji bulgusu: oyun Energy Super / Ultra Amount'u yuzde olarak yaziyor, `effect-models.ts` duz sayiyor; hala acik. Ne rehber ne de takim ekrani `effect-models.ts`'in energy puanlamasini kullaniyor; o puanlama yalniz eski motorun icinde (aramanin baslangic noktalarindan biri ve `analysis:compare`); o puanlamaya guvenilmeden once dogrulanmali
- Testler: `npm test` 682 test, 680 gecti, 0 basarisiz, 2 atlandi (kurulu oyun testleri); `npx tsc -b` ve `npm run build` temiz (yalniz chunk boyutu uyarisi: 858.64 kB / 146.42 kB gzip); `npm run check:public` 0 bulgu
- Belgeler: README.md / README.tr.md (save'i alma, gizlilik, save scriptleri, yeni build adimlari), roadmap.md (Proje 2-4 v1 tamam, acik noktalar), yerel gelistirici belgesi (mimari, guvenlik kurallari, yeni build adimlari)
- Acik noktalar (roadmap.md > Acik Noktalar, Proje 2-4 sonrasi): oyun ici kontroller (findings D.3), modellenmeyen sistemler, `save:heroes` / `game:sync-combat-styles` v17'ye uyarlanmadi, ana paket boyutu (model JSON dahil), Energy Super / Ultra yuzde-duz sorusu
- Siradaki: save'den takim kurucu (sahip olunan hero'lar ve rank'ler), orani olmayan para birimleri icin iki save farkindan gelir hesabi, web sitesi ve yayin

### 2026-10-27 / 2026-10-28 (Proje 5b: takim motoru)
- Kapsam: takim kurucu artik eski motorun secimini degil, oyunun kendi formulleriyle aranan takimi gosteriyor. Eski motor (`team-builder.ts`, `effect-models.ts`) degismedi; yalniz aramanin baslangic noktalarindan biri ve `analysis:compare` icin duruyor; ekranda secimi gosterilmiyor
- Katmanlar:
  - `pipeline/team-model/*.json` (19 elle yazilmis tablo): combat style'lar, synergy / milestone birikimi, hero attribute'lari, 42 hero skill'i (mastery, guc, zamanlama), hedef verimleri ve oldurme kurallari, dalgalar ve dusmanlar, harita perk'leri ve yerlesim bonuslari, hedef metotlarinin okudugu her save alani. Her sabitte `evidence` (`sinif::metot` + IL offset) ve durum (`verified` / `inferred` / `modelChoice` + gerekce); TS kodunda oyun sabiti yok. IL'e dayali testler `forensics/research/2026-10-27-team-formulas/` altindaki dokumleri yeniden okur (yoksa atlanir). Bes `goals-account-*.json` tablosunun kayitlarini yerel bir script IL dokumlerinden uretir (`goals/probes/model-c/gen-account.mjs`); bugun kayitlari birebir yeniden uretiyor ama elle eklenen `purchaseScale` blogunu ve `notModelled` gerekcelerini yazmiyor, yeniden calistirilinca geri konmali
  - Hesap (`src/lib/team-account/`): save -> `TeamAccount`; `readMapPresets`; `neutralTeamAccount` (bonussuz yeni hesap). Okunan save alanlari tablolardan turetiliyor; eksik alan acik hata
  - Kapali form (`src/lib/team-eval/`): float32 birikimler (synergy her aktif sahip kopyasi icin carpilir, ust sinir yok; oyunun kendi kurali, `cq::bml` -> `cq::bmn`; ama takimda bir hero'dan en fazla 3 kopya olur, oyunun kart siniri: `aggregation.json` `activation.copyCap`, `cm::blv` / `cx::updPanel`; siniri asan takim hicbir hedefte verim almaz, arama boyle takim kurmaz, boyle preset `tooManyCopies` olarak isaretlenir), hero DPS, haritanin dusman yollarinda oldurme paylari (deterministik one-shot yarisi: 3 baslangic fazi, her biri 2 isinma + 6 sayilan dalga, ekstra boss dalgalari, takilan yarisi durduran olay butcesi), aura ve isaretler, proc'lar, boss ve zamanli boss odulleri, oyunun cevrimdisi gecme testi, "neden bu takim" faktorleri. Birikimi float32 sinirini asan takim hicbir hedefte verim almaz (tasma korumasi). Satin alma bayraklari en iyi dalgayla olcekleniyor (`ci::biw`, `purchaseScale`)
  - Simulasyon (`src/lib/team-sim/`): ayni kurallar kare kare, oyunun rastgele zarlariyla, tohumlu (`src/lib/rng.ts`, mulberry32; `Math.random` yok); `simulateMean` tohumlu calistirmalarin ortalamasi
  - Arama (`src/lib/team-search/`, `src/workers/team-search.worker.ts`): kapali form uzerinde tohumlu yerel arama (gecme testini gecen her takim verimine gore, gecemeyenlerin hepsinin onunde; gecemeyenler, kazansalar da kazanmasalar da, gecme testi paylarina gore siralanir, gecmeye en yakin once, boylece duvara yakin arama gecen takima dogru ilerler; hicbir takim gecemezse gosterilen takim gecmeye en yakin olan; tasan ya da kopya sinirini asan takim her takimin altinda; hicbir baslangic gecemezse hedef cekirdekleri hedefin skill hero'larindan degil analizin en iyi hero'larindan kurulur); simulasyonla iki asamali yeniden siralama (formulun ilk 8'i, bir hero dizilimi en fazla 2 kez, 8 tohum x 10 dalga; ilk 3'u 12 tohum x 40 dalga); yeniden siralamaya ayrilan zaman payi; `maxEvaluations` ile tekrarlanabilir; worker sozlesmesi `{ req, ctxInput }` -> `{ ok, result | error }`. Arayuz min(4, cekirdek - 1) worker calistirip `mergeResults` ile birlestiriyor; hizli arama 4 sn (cevap degisiklikten sonra 5 sn icinde), derin arama 30 sn
  - Arayuz: hedef, harita, "Hesabimla", hero rank ve seviyesi (yeni hesap), farm dalgasi; haritada takim (style, Skill Support, menzil); YieldCard (hizli cevap gecen takim bulamadiysa ya da hicbir takim dalgaya ulasmadiysa "Derin ara"ya yonlendiren satir; derin cevapta ve ayni ayar icin derin arama calisirken yok), CompareCard (preset'ler kayitli Skill Support ve menzil ayarlariyla; gurultu bandinin altinda "aşağı yukarı aynı"), FactorCards, durustluk satiri. Save upgrade rehberinde yuklenir ve iki ekranda da gecerlidir
- Dogrulama (yerel rapor: `forensics/research/2026-10-27-team-formulas/validation.txt`; notr hesap rank 3139, seviye 6000, dalga 5000; simulasyon 12 tohum x 40 dalga):
  - Referans takimlar (ekran goruntusu preset'i, oyunun ornek takimlari, Barren Desert preset'leri, eski motorun secimi): notr hesapta kapali form simulasyonun 0.03 log10 icinde (18/18); gercek save'de 18'in 15'i, sapanlar oldurme rolu belirsiz takimlar (en buyuk +0.15)
  - Aramanin en iyisi referans takimlarin cok ustunde (notr Barren exp derin 7.26 vs en iyi preset 4.29, oyunun takimlari 3.50; Lava altin 27.0 vs 10.0; Sunny enerji 3.58 vs 2.38). Fark, tek hedefin carpanlarinin ust uste yigilmasindan geliyor (tycoon / grand arcanist dokuz hero, tek bir industrialist ya da commerce baron oldurucu, cogu hero'da Skill Support, hedef synergy'lerinin sahip kopyalari); yigma kurali oyunun kendisi, ama simulasyon ayni kodu kullandigi icin buyuklugunu yalniz IL kaniti ve oyun ici test dogrular
  - Duvara yakin top-8 (Barren exp 12124, Lava altin 11819, Snow dps 13913; iki tohum, iki derinlik): aramanin yeniden siraladigi kume icinde formulun ilk 30'unun simulasyonca en iyisi 8 calistirmanin 8'inde ilk 8'de (ekonomi hedeflerinin 6 calistirmasinin 6'si; 2 dps calistirmasi kendiliginden tutuyor, simulasyonlari formulun ayni); iki asama ona gore en fazla 0.017 kaybetti. Hero dizilimi siniri olmasa iki kez kacirilacakti. Duvara yakin aramanin en iyisi o zaman bazen gecme testini gecemiyordu; arama artik gecen her takimi gecemeyen her takimin onune koyuyor
  - Bilinen bosluklar: duvara yakin bosluk aramanin kendi takimlarinda iki yonlu (exp ve altin ±0.3'e kadar sapiyor); ekran goruntusu takiminin 12000'deki +0.26 / +0.36'si tek yonlu durum (kapali form az oduyor), iki durumlu oldurme rolleri (notr Island forester takimi -0.11; kapali form fazla oduyor; eski ballista + 2 archer ornegi -0.22 dort ranger'la kopya sinirini asiyordu, sinir icindeki 2 archer'li takim +0.006), archer isaretleri 3 / 2 / 1 archer'la 0.02 icinde (yerine gecen hero'lar kopya siniri icinde)
  - Uye sirasi: yaris ve simulasyon ayni anda olan olaylari takim listesi sirasinda cozuyordu; oyun Unity'nin sirasinda. Ayni hero'lar ayni yerlerde, farkli liste sirasiyla gercek bir preset'te 0.8 log10'a kadar fark (oldurme rolu el degistiriyor); aramanin kendi takimlarinda cogunlukla 0.05'in altinda. Artik kapali form, simulasyon ve preset karsilastirmasi uyeleri slot sirasina diziyor (`goals.json` `killRules.killShare.memberOrder`, `modelChoice`); oyunun kare icindeki sirasini oyun ici bir kontrol belirleyebilir
  - Gercek save'de hizli / derin arama (Barren Desert EXP, 4 worker; diger yuk: oyun ve dev sunucusu, cekirdeklerin %33-38'i): bes hizli arama 0.57 log10 araliginda (yuk altinda arayuzde 2.1 gorulmustu), iki derin arama ayni takimi buldu ve her hizli aramanin 0.7-1.3 log10 ustunde. Guvenilecek olan derin arama
- Oyun ici kontrol adimlari ve beklenen farklar dogrulama raporunda (5. bolum): takimi gosterildigi gibi kur (style, Skill Support, menzil; hero'lari slot sirasiyla yerlestir), farm dalgasinda 20-40 dalga oynat (exp ve dalga enerjisi yalniz yeni dalgalarda), bakiye farkini dalga sayisina bol, YieldCard ile karsilastir. Beklenen farklar: hero rank'leri (notr modda tek rank), modellenmeyen harita perk'leri, `notModelled` listeleri, oldurme rolu ve uye sirasi
- Testler: `npm test` 1269 test, 1265 gecti, 0 basarisiz, 2 atlandi (kurulu oyun testleri), 2 todo (duvara yakin exp; notr Island forester altin takiminin iki durumlu oldurme rolu); `npx tsc -b` ve `npm run build` temiz (yalniz chunk boyutu uyarisi: ana paket 1613 kB / 290 kB gzip, arama worker'i 181 kB)
- Belgeler: README.md / README.tr.md (takim kurucu: neyi hesapliyor, neyi hesaplamiyor, hesapla kullanim; yeni build'de `pipeline/team-model/` kontrolu), roadmap.md (Proje 5b, acik noktalar), yerel gelistirici belgesi (takim motoru mimarisi ve degismezleri, yeni build adimlari, hesap tablosu uretecinin kullanimi)
- Acik noktalar (roadmap.md > Acik Noktalar, takim motoru sonrasi): `W` ve oldurme payinin oyun ici kontrolu, uye sirasi model secimi (slot sirasi; oyun ici kontrol), bilinen model bosluklari, "belirli bir hero'ya EXP" secenegi, ana paket boyutu (tembel yukleme planli), hizli aramanin yuke bagli dagilimi
- Siradaki: orani olmayan para birimleri icin iki save farkindan gelir hesabi, `save:heroes` / `game:sync-combat-styles`'in v17'ye uyarlanmasi, web sitesi ve yayin

### 2026-12-24 (v1.0 hazirligi: build gecis araclari, kart siniri, yayin paketi)
- Durum: Steam'deki surum v17.1 (build `c597294a228a43e8bbde7b33d029fb64`, Steam 27529388). Arada cikan v17.03 kabul edilmedi. v17.1'e gecis suruyor: veri hatti v17.1'de "unreviewed build" duragina kadar temiz calisiyor ve diff raporunu yaziyor. Kabul ve v17.1'in model icerigi henuz yapilmadi; sitedeki veri hala v17.02
- Kanit tasima araclari (oyun kodundaki sinif ve metot adlari her build'de degisiyor):
  - `GameIl il-map --old <dll> --new <dll> [--methods <liste>] --out <json>`: eski build'in metotlarini govdelerine gore yeni build'e esler. Durumlar: `identical` (govde ve cagirdigi her metot ayni), `calleesChanged`, `changed` (en yakin adaylar), `ambiguous`, `missing`, `uncalled` (obfuscator'in kullanilmayan kopyasi); alanlar icin `field`, oyun disi tipler icin `external`, bilinmeyen ad icin `unknown`
  - Okunur adli tiplerdeki obfuscated metotlari ve sira numarasi kayan derleyici tiplerini de esliyor. Yeri belirsiz obfuscated alanlari, ayni govdeli metot ciftlerinin oylariyla esliyor
  - `il-map` cagiranlara bakmaz: govdesi ayni bir metodun yeni cagiranlari olabilir
  - `GameIl member --assembly <dll> --name <Tip::ad>`: adin metot mu, alan mi, hicbiri mi oldugunu soyler
  - `npm run il:evidence -- list | report | dump | remap`: tablolarin alintiladigi adlar, kisi bekleyenlerin raporu, arastirma `il/` klasorlerine yeni build dokumleri, tablolarin tek seferde yeniden yazilmasi
  - `remap --dry-run` yazmadan listeler. `remap`, acik bir ad varken ya da bir tablo eski build'de degilken hic yazmaz. `buildGuid` alani olmayan dosyalar (`neutral-context.json`) yalniz tam kosuda isleniyor
  - Tasima iki fazli: once her alan kendi acik adlarini onaylar (`confirmed-*.json`), sonra tek bir tam remap; offset ve anlam yeni dokumlerden ikinci fazda duzeltilir
- Yeni build dersleri (v17.1):
  - `GameIl index` iki rolde belirsiz kaldi. Arastirma hucresi: v17.1'de hucreleri `upgCategory` ekleyen, sahnede pasif ve hicbir dugmenin acmadigi ikinci bir arastirma paneli var. Gems hucresi: mastery hucreleri dalga sarti alanlarini kazandi. Iki rolun imzasi `Without` ile daraltildi; fixture varyantlari eklendi
  - Unity surum kurali: type tree'ler, oyun MonoBehaviour'larini tasiyan dosyalarin tek surumu icin uretiliyor. Oyun klasorundeki baska dosyalar (Unity'nin yerlesik kaynaklari, Addressables paketleri) baska surum tasiyabilir
  - `expectations.json` `label` oyunun kendi surum sayisi: oyun surum metnini (`Application.version`, v17.1'de "17.10") sayiya cevirip save'in `lastVersionPlayed` alanina yazar (17.1)
  - Build'e bagli testler her build'in degerlerini yan yana tutuyor (`tests/helpers/env.mjs` `PINNED_BUILDS`); bir build'in kontrolleri o build'in snapshot'i varsa calisiyor, expectations degismeden once de sonra da gecerli
- Eski araclar v17 save'ine uyarlandi:
  - `save:heroes`, `save:decode` ciktisini sayfanin save koduyla okuyor; rank `listHeroDataPrefabs`'ten (sira = HeroId), kisisel alan ciktiya gecmiyor, girdi ve cikti `forensics/` altinda
  - `game:sync-combat-styles` v17 disindaki listeyi reddediyor
  - Combat style priors 2026-12-24 save'inden yeniden uretildi (42 hero, 420 ornek). Eski motorun kayitli onerileri bu priors'la yeniden kaydedildi (`forensics/baselines/engine-matrix.A.priors-v17.json`); eski kayit tarih olarak duruyor
  - `locate-game.mjs` zaten `System32\reg.exe` kullaniyordu; test adi duzeltildi
- Kart siniri: "Hesabimla" aramada bir hero, en fazla oyuncunun elindeki kart kadar noktada duruyor, yani min(copyCap, numCards). Kanit `aggregation.json` > `activation.copyCap.cards`; hesap katmaninda `HeroState.cards`. Elindeki karttan fazla kopya tutan preset `overCards` olarak isaretleniyor. Yeni hesap ve "Hesabimla" kapaliyken sinir 3
- Takim ekrani surum notu: save takim verisinden farkli bir oyun surumundense "Hesabimla" altinda bir satir bunu soyluyor (`account.versionNote`; karsilastirma rehberin `versionCheck`'i, veri surumu `game-data.json` `source.label`)
- Yayin paketi:
  - Vite `base: './'` (site herhangi bir alt klasorden calisiyor). `manualChunks`: React ve oyun verisi ayri parcalar
  - Upgrade rehberi ayri parca olarak tembel yukleniyor. Yuklenemezse sayfa yenilemeyi oneriyor (`guide-loader.ts` `withLoadFallback`, `GuideLoadFailed`)
  - `package.json` 1.0.0
  - `.github/workflows/ci.yml`: Windows, Node 22, .NET 8; `npm ci`, build, test, `check:public`
  - `.github/workflows/pages.yml`: GitHub Pages; Pages acilana kadar yalniz elle calisiyor
  - CI'da siki sure butceli dort test atlaniyor (`LOCAL_TIMING`), yerelde calisiyor
- Belgeler: README.md / README.tr.md (kart siniri, surum notu, CI ve Pages, yeni build adimlari, uyarlanan save scriptleri)
- Acik: v17.1 kabulu ve model icerigi; kapsam disinda kalanlar icin bkz. roadmap.md

### 2026-12-24 (v17.1 kabulu ve otomasyon artislari)
- v17.1 kabul edildi.
  - Yayinlanan veri v17.1 (build `c597294a228a43e8bbde7b33d029fb64`, Steam 27529388); `pipeline/expectations.json` guncellendi.
  - `FIRST_CURRENT_VERSION` 17.1: daha eski save'ler "oyunu guncelleyip tekrar kaydet" mesaji aliyor.
  - Veriden yeni bir save'de rehber yalniz bir surum notu gosterir; oneriler ayni kalir.
  - v17.1'in iki yeni upgrade'i modelde; ornek takimlar ve `gen-account` yeniden uretildi.
- Otomasyon artislari (Task 6) takim motorunda:
  - Kural (`cf::bba`). `isAutomationActive` acikken fonksiyonu sekiz slottan birinde takili her artis, save'deki seviyesiyle (yuklemede `ci::bje(max)` ile kisilir), float32'de:
    - `Amount = 1 + 0.01 x L x bje`;
    - `n = L / 3 > 0` ise `SuperAmount = 1 + 0.01 x n x bje x F` ve `SuperChance = n x bje`;
    - `bje = atolye seviyesi x sabit` (`ci::bjc x ci::bjd`).
  - Tablo:
    - `goals-account-other.json` `automation` blogu. `hand-edits.json` `other.automation` icinde yaziliyor; `gen-account` onu `purchaseScale` gibi tasiyor.
    - 20 yeni save alani `level` turuyle `deriveTeamFields`'e giriyor; eksik alan acik hata.
  - Kod:
    - `src/lib/team-eval/automation.ts`; `account.ts`'de `automation` op'u faktor veriyor.
    - Altin kill basina ikinci kez carpiliyor (Amount^2, `goals.json` `automationGold`).
    - "Neden bu takim"da `automation` faktoru (TR "Otomasyon", EN "Automation").
  - Model secimi: seviye save'deki deger; oyun sirasinda baslangic degerinden Max'a yukselisi modellenmiyor (`notModelled` `automationRamp`).
  - Etki (log10):
    - notr hesapta 0;
    - sahibin v17.1 save'inde (Barren Desert, dalga 26330, yalniz exp artisi takili, L20: x4 / x2.8 / +36) presetlerde exp +1.16 ile +1.36 arasi.
- On incelemeler: `forensics/research/2026-12-24-v17-1/task{6,7,8}-*.md`. Suren isler:
  - Task 7: necromancer ve warlock cooldown buff'i; on incelemede faz kilitlenmesi bulgusu.
  - Task 8: veteran ve ballista mastery biriktiricileri.
- Yorum denetimi: `forensics/research/2026-12-24-v17-1/comment-audit.md`. Kaynak yorumlarinda eski build adlari var; duzeltme Task 7 ve 8'den sonra.

### 2026-12-24 (Task 7 ve 8: cooldown buff'i ve mastery biriktiricileri; yorum duzeltmeleri)
- Necromancer ve warlock cooldown buff'i (Task 7):
  - Kural (`cl::bmo`): cast, menzildeki her hero'ya (kendisi dahil) degeri ve kendi aktif suresini yazar.
    - warlock sabit `1.5 + 0.05 x sp`; necromancer hedef basina `U(1.25, 1.5 + 0.05 x sp)`;
    - son yazan ezer; iki farkli buff carpilir;
    - hedefin cooldown'u yalniz kendi aktif suresi bitmisken buff'la akar.
  - Cast'ler periyodik oldugu icin buff alan hero'nun dongusu cast eden hero'nunkine kilitlenebiliyor; buff boylece hedefin aktif suresine dusup bosa gidiyor. Kapali formulden bu yuzden vazgecildi.
  - Kapali form olay replay'iyle oynuyor (`cooldown-replay.ts`, `cooldown-buffs.ts`; `skill-timing.json` `cooldownSpeed` `buffTiming` model secimi). Simulasyon kurali kare kare oynuyor.
  - Etki: sahibin v17.1 save'i, Preset 2, Barren Desert, exp: kapali form +0.287 log10, simulasyon +0.292.
  - Necromancer veya warlock'lu takimlar daha yavas degerlendiriliyor; hizli arama boyle hesaplarda daha az takim deniyor.
- Veteran ve ballista mastery biriktiricileri (Task 8):
  - Kural: auralarinin kapsadigi bir dusman her oldugunde (kim oldurse) tipteki her kopya adim kadar buyur; sinir float32'de 100 ya da 101 adim; kopya kendi aktif suresi bitince sifirlanir; dusman kapsayan etkin kopyalarin en buyugunu alir.
  - Ballista kill exp'i, veteran super exp miktarini carpar; trainer'da bonusun yarisi sayilir.
  - Kapali form zaman ortalamasi: etiketli oldurmeler Poisson akisi (`mastery-accumulator.ts`, `skill-mastery.json` `accumulator` `timeAverage` model secimi).
  - Etki: sahibin exp preset'lerinde exp x1.4 ile x3.8 arasi. Kapali form katkiyi simulasyondan %5-10 fazla buluyor.
- Yorum duzeltmeleri (`comment-audit.md`):
  - `src/` yorumlarinda 134 eski build adi v17.1 adlarina cevrildi; karisik kullanilan adlarda (`ci::bfb`, `cl::blm`) yalniz eski anlamdaki yerler degisti.
  - Uc alintinin offset'i yeniden okundu.
  - `da::fbu` -> `da::clickedExtrasButton`.
  - `log10.ts` yuvarlama modu `'cdk'` -> `'bigRound'`.
  - `goals.json` arithmetic kisa adlari `cfp`, `cfm`, `cfc` oldu.
  - Testlerdeki `cdk` anmalari `cfc` oldu.
  - `enemy-hp.ts` yorumunda `bhc`, `ci::bhx` diye nitelendi.

### 2026-12-24 (hasar mastery'si: scout cast vurusu ve praetorian canli ultra crit'i)
- Bulgu (IL):
  - Hasar hedefi ve offline clear testi oyunun beklenen DPS'i `cl::bkq`. Bu metot stat metotlarini (`bky`, `bla`, `blc`, `ble`, `blg`, `bli`, `bkr`, `bkt`) `false` ile cagiriyor; canli crit alanlarini yazan `cl::bko` ise `true` ile.
  - Her stat metodunda bir `ldarg.1; brfalse` anahtari var (`blc` IL_006E, `ble` IL_0094, `blg` IL_0058, `bli` IL_0077).
  - 14 hero'nun hasar mastery terimleri ya bu anahtarin arkasinda ya da canli kodda (`by::zt`, `cl::bmo`, `cl::Update`, `by::Update`).
  - Hasar hedefinin mastery ile degismemesi bu yuzden dogru: oyun da bu terimleri saymiyor. Temel skill buff'lari da ayni sebeple disarida (`goals.json` `notModelled` > `temporaryBuffs`).
  - Tablo: `skill-mastery.json` `whens` (window, cast, aura, always, liveHits). Test `tests/team-model-live-hits.test.mjs` anahtarlari ve terimlerin yerini IL'den yeniden okuyor.
- Uygulanan:
  - Scout `castHitMultiplier`:
    - cast vurusu x f32(2.5 x mp x L);
    - hedefin 4 birimlik cevresindeki her canli dusmana ayni vurus (`by::zt` IL_0958-IL_0A24);
    - yaris (`race-members.ts`) ve simulasyon (`world.ts`) oynuyor.
  - Praetorian `ultraCritDamage` (`whens` `liveHits`):
    - canli vuruslarda ultra crit hasari x f32(1 + 1.5 x mp x L), aktif olsun olmasin;
    - yalniz simulasyon oynuyor (`HeroStats.liveCrit`, `mastery.ts` `liveCritOf`).
  - Kapali formun cok-vurus DPS'i `cl::bkq` crit'inde kaldi (`closedForm` model secimi):
    - canli ultra crit bin vurusta bir dusuyor ve cogu overkill;
    - beklentisi kapali forma konunca sonuc -0.09..+0.11 oynadi, simulasyon ise en cok 0.01.
- Disarida kalan: `notModelled` > `damageMastery`, 13 hero.
  - Canli kisimlari, yaris ve simulasyonun oynamadigi skill buff'larini ve bleed'leri uzatiyor.
  - Roadmap "Kapsam disi" 1 artik "canli skill buff'lari".
- Bilinen sinir: kapali form cast vuruslarini yalniz yaris oynanirken sayiyor (bir hero duz vurusla tek atista oldururken). Duvara yakin cok-vurus bandinda cast'ler yalniz simulasyonda.
- Sahibin save'i (scout L2, praetorian L1):
  - Barren Desert EXP, Island Hideout energy ve hasar aramalarinda once ve sonra ayni takim, ayni deger.
  - Kapali form ile simulasyon farki: -0.016, -0.007, 0.
  - Scout ya da praetorian'li presetler dalga 26330'da tek atista olduruyor; mastery orada bir sey degistirmiyor.
- Notlar: `forensics/research/2026-12-24-v17-1/damage-mastery.md`.
