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
  - `npm run save:decode`
  - cikti: `forensics/NewUserData.decoded.json`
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
- Kullanici once rank seciyor
- Sonra hedef etkiyi seciyor
  - `DPS`
  - `Gold`
  - `Attack Speed`
  - `Energy`
  - `Cooldown`
  - `Crit`
  - `Skill`
  - `Exp`
- Uygulama o rank ve altinda acilan uygun sinerjileri listeliyor
- Sinerji secilince uygulama:
  - secili sinerjiyi gosteriyor
  - matematiksel olarak onerilen takim kurgusunu veriyor
  - destek sinerjilerini gosteriyor
  - takimdaki hero milestone etkilerini listeliyor
- Eski kategori-once akis kaldirildi; yeni akis `rank -> etki -> sinerji -> sonuc`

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
