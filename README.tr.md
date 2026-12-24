# Idle Hero TD Team Builder

[English](README.md)

**Siteyi aç: <https://suspiriaa.github.io/IdleHeroTD-Help/>**

**Idle Hero TD** için hayran yapımı, sayfanın üstünden değiştirilen iki ekranlı bir yardımcı:

- **Takım kurucu** (`#team`). Bir hedef (hasar, altın, enerji ya da exp), oyunun 7 haritasından birini ve farm yaptığın dalgayı seç. Sayfa o hedeften dalga başına en çok getiren 10 hero'luk takımı arar ve haritanın gerçek hero noktalarında gösterir: her hero'nun combat style'ı, Skill Support ve menzil ayarı, takımın açtığı synergy'ler ve neden seçildiği. Save'in yüklüyse kendi hero'larınla arar ve sonucu kayıtlı preset'lerinle karşılaştırır. Bkz. [Takım kurucu](#takım-kurucu).
- **Upgrade rehberi** (`#upgrades`). Kendi save'ini getir; nerede durduğunu, seni neyin tuttuğunu ve her para birimiyle şimdi ne alman gerektiğini gösterir. Bkz. [Upgrade rehberi](#upgrade-rehberi).

Her şey oyunun kendi görselleriyle çizilir. Site önce masaüstü tarayıcı için tasarlandı, backend yok ve tamamen oyundan çıkarılmış hazır JSON verisiyle çalışır.

## Takım kurucu

Takım kurucu bir takımı oyunun kendi kodundan, oyunun **v17.1** sürümüne göre okunan formüllerle puanlar: divine crit'e kadar crit kademeleriyle hero hasarı, combat style'lar, synergy'ler, işaret ve auralarıyla hero skill'leri, haritanın düşman yollarında her öldürmeyi hangi hero'nun yaptığı, super, ultra ve divine proc'lar, boss'ların ve zamanlı boss'ların ödülleri ve oyunun bir takımın dalgayı geçip geçmediğine baktığı offline kontrol. Bir arama bu formüllerle çok sayıda takım dener; en iyi birkaçı, aynı kuralları oyunun rastgele zarlarıyla oynayan bir dalga simülasyonunda yeniden oynatılır ve kazananı simülasyon seçer.

İki takım etkisi tek bir formülden okunmaz, oynatılır:

- **Necromancer ve warlock cooldown buff'ı.** Bir cast, büyüyü yapanın menzilindeki her hero'nun (kendisi de dahil) skill cooldown'unu büyüyü yapanın aktif süresi boyunca hızlandırır. Cast'ler periyodik olduğu için buff çoğu zaman buff alan hero'nun kendi skill'i sürerken, cooldown akmıyorken gelir; sayfa her hero'nun gerçek cooldown'unu bulmak için cast'leri ve cooldown'ları oyunun kuralıyla yeniden oynatır.
- **Veteran ve ballista mastery'si.** Mastery bonusu, aurasının kapsadığı bir düşmanın her öldürülmesinde (kim öldürürse öldürsün) büyür ve hero'nun skill'i bitince sıfırlanır; sayfa zaman içindeki ortalamasını kullanır.

### Sayfada

- **Verim.** Takımın farm dalgandaki getirisi: yeni dalga başına exp, dalga başına altın, yeni dalga başına enerji; hasar hedefinde takımın saniyedeki hasarı. Arama, farm dalgasını oyunun kendi çevrimdışı kontrolüne göre geçen bir takımı, verimleri ne olursa olsun geçemeyen her takımın önüne koyar; geçemeyenleri de geçmeye ne kadar yakın olduklarına göre sıralar. Sayfa verimin yanında takımın geçip geçmediğini söyler. Bulduğu takımların hiçbiri geçemiyorsa bunu söyler ve en çok kazananı değil, geçmeye en yakın olanı verimiyle birlikte gösterir. O dalgada hiçbir takım bir şey kazanamıyorsa sayfa nedenini söyler. Altında, geçerli olduklarında birer satır: hedefin zamanlı boss'unun öldürme başına ödülü (verime dahil değil) ve o dalgadaki kalkan bilinmiyorsa verimin bütün kalkanların ortalaması olduğu.
- **Takım.** Haritanın hero noktalarında en fazla on hero; her birinin combat style'ı, işe yaradığı yerde Skill Support ayarı ve menzil ayarı. Oyundaki gibi bir takımda bir hero'dan en fazla üç kopya olur: oyunda bir hero'nun en fazla üç kartı vardır ve her kart bir kopya yerleştirir. Save'inle aramada bir hero, elindeki kartı kadar noktada durabilir; toplamda ondan az kartı olan bir hesap ondan az hero alır, kalan noktalar boş kalır.
- **Preset'lerin.** Save'in varsa, o haritadaki en iyi kayıtlı preset'in, hero'larına verdiğin Skill Support ve menzil ayarlarıyla, önerilen takımla karşılaştırılır; ikisi de senin hero seviyelerinle. Fark simüle edilen koşuların oynaması içindeyse sayfa ikisini aşağı yukarı aynı sayar; farm dalgasını yalnız biri geçiyorsa her satır geçip geçmediğini söyler. Okunamayan ya da bir hero'dan oyunun izin verdiğinden ya da elindeki kartından fazla kopya tutan bir preset nedeniyle listelenir. Hero'ları başka bir hedefleme ayarı (skill yok, skill yalnız boss'lara, boss'lara odaklan) kullanan preset karşılaştırılmaz, çünkü hesap bu ayarları dışarıda bırakır ve değerini veremez: karşılaştırmaya alınmayanlar arasında listelenir, karşılaştırma böyle bir ayarı olmayan en iyi preset'inle yapılır; hepsi böyle bir ayar kullanıyorsa karşılaştırma gösterilmez.
- **Neden bu takım.** Verimi en çok değiştiren birkaç şey (proc'lar, combat style'lar, synergy'ler, skill'ler), her biri bir çarpan olarak.

Hızlı arama her ayar değişikliğinden sonra 4 saniye çalışır; sonucu yaklaşık 5 saniye içinde gelir. **Derin ara** 30 saniye çalışır. Hızlı aramanın sonucu çalıştırmadan çalıştırmaya, en çok da meşgul bir bilgisayarda değişebilir; güvenilecek olan derin aramadır. Duvar, yalnızca en güçlü takımların geçebildiği bir farm dalgasıdır. Ona yakınken simülasyon hızlı aramanın 4 saniyesinin çoğunu alır: geçen bir takım varken hızlı arama onu bulamayabilir, derin arama çoğu zaman bulur. Verim kartı her hızlı cevapta **Derin ara** düğmesine yönlendirir: cevap farm dalgasını geçmiyorsa (geçemeyen bir takım ya da "bu dalgaya ulaşan takım yok") dalgayı geçen bir takım için, geçiyorsa daha güçlü bir takım için (meşgul bir bilgisayarda hızlı arama, derin aramanın bulduğunun çok altında kalabilir). Derin arama kendiliğinden başlamaz. Necromancer ya da warlock içeren takımların değerlendirilmesi daha uzun sürer (cooldown replay'i); bu yüzden onları tutan bir hesapta hızlı arama daha az takım dener, orada güvenilecek olan derin aramadır.

### Hesabınla

Save'ini upgrade rehberinde yükle (takım kurucu oraya bağlantı verir; bkz. [Save'ini al](#saveini-al)). Save o zaman iki ekranda da geçerli olur ve **Hesabımla** anahtarı açılır: hero rank'leri, seviyeleri, mastery, ascension, attribute'lar, hesap upgrade'leri (kalıcı Prestige ve Tournament bonusları da), harita perk'leri ve taktığın otomasyon artışları (hasar, altın, enerji ya da exp; save'deki seviyesinde) save'den gelir, arama yalnızca sahip olduğun hero'ları, her birini elindeki kartı kadar noktada kullanır ve farm dalgası şu anki koşunun dalgasıyla başlar. Save'in takım verisinden farklı bir oyun sürümündense anahtarın altındaki bir satır bunu söyler: oyunun o zamandan beri değiştiği yerlerde sonuçlar sapabilir. Save yoksa ya da anahtar kapalıysa arama, ayarladığın hero rank'i ve seviyesinde, hiçbir hesap bonusu olmayan yeni bir hesapla yapılır; farm dalgası da sen yazmadıkça 1000'den başlar. Save, [Gizlilik](#gizlilik) bölümünde anlatıldığı gibi tarayıcında kalır.

### Sınırlar

- Modellenmeyenler: büyüler, reklam bonusları, etkinlikler ve onların düşmanları, dalga perk kartları ve yalnızca bir koşu boyunca süren diğer güçlendirmeler; bir otomasyon artışının seviyesinin oyun sırasında yükselmesi (save'deki seviye sayılır); menzildeki düşman sayısına, bir hero'nun aynı hedefte ne kadar kaldığına ya da uzaklığa bağlı skill etkileri; düşmanların hero'ları sersemletmesi. Tam liste `pipeline/team-model/` içindeki `notModelled` kayıtlarındadır.
- Simülasyon oyunun rastgele zarlarını birkaç düzine dalga boyunca oynar. Daha uzun bir koşudaki şans, kare hızı etkileri ve oyunda olayların sırası yine de farklı çıkabilir.
- Sayılar tahmindir. Oyunda kontrol et: takımı gösterildiği gibi kur (style'lar, Skill Support, menzil), farm dalgasında birkaç dalga oynat ve oyunun gösterdiği exp, altın ya da enerjiyi sayfayla karşılaştır.

## Upgrade rehberi

Rehber save'ini tarayıcıda okur, düşman HP eğrini ve her upgrade'in maliyetini oyunun kendi kodundaki gibi hesaplar, satın alabileceklerini maliyet başına kazandırdıkları dalgaya göre seçer. Oyunun Windows'ta registry'de, Mac'te tercihler dosyasında, Steam Deck ya da Linux'ta Proton önekindeki `user.reg` dosyasında tuttuğu save'i okur.

Rehber oyunun **v17.1** sürümüne göre hazırlandı (oyunun ayarlar menüsünde görünen sayı; build'in kendi sürüm metni 17.10): upgrade maliyetleri bu build'den okundu; sayfa da bu sürümü gösterir.

### Save'ini al

1. Oyunu kapat ya da oyunda Ayarlar → Kaydet'e bas; böylece kayıtlı kopya güncel olur.
2. Win+X'e basıp PowerShell'i aç.
3. Şu komutu yapıştırıp Enter'a bas. Save'ini panoya kopyalar (sayfa aynı satırı bir kopyala düğmesiyle gösterir):

   ```powershell
   $k='HKCU:\Software\Swell Games LLC\IdleHeroTD';$n=(Get-Item $k).GetValueNames()|?{$_ -like 'NewUserData_h*'};[Text.Encoding]::ASCII.GetString((Get-ItemPropertyValue $k $n)).TrimEnd([char]0)|Set-Clipboard
   ```

4. Sayfadaki yapıştırma kutusuna tıklayıp Ctrl+V'ye bas. Aynı metni içeren bir `.txt` dosyasını ya da oyunun registry anahtarının bir `.reg` dışa aktarımını da kutuya sürükleyebilirsin.

Mac'te ya da Steam Deck'te komut yok: oyundan çık, sonra save'i tutan dosyayı yapıştırma kutusuna sürükle (ya da "Dosya seç"e bas):

- **Mac:** `~/Library/Preferences/` içinde adı `IdleHeroTD.plist` ile biten dosya (örneğin `com.Swell-Games-LLC.IdleHeroTD.plist`). Dosya penceresinde ⌘⇧G yazılan bir yolu açar.
- **Steam Deck / Linux (Proton):** Steam kütüphanendeki `steamapps/compatdata/2897580/pfx/user.reg`; Deck'te `~/.local/share/Steam/steamapps/compatdata/2897580/pfx/user.reg`. Gizli klasörleri Ctrl+H gösterir.

Sayfa bu dosyalardan yalnızca save değerini okur: `.plist` içinde `NewUserData`, `user.reg` içinde `Software\Swell Games LLC\IdleHeroTD` altındaki `NewUserData_h…`. Mac ve Steam Deck okuması oyunun kodundan ve dosya biçimlerinden kuruldu, ama henüz gerçek bir Mac ya da Deck save'iyle denenmedi; seninki okunmazsa lütfen bir issue aç.

Komut yalnızca `NewUserData_h*` değerini okur ve panodan başka hiçbir yere yazmaz. v17.1'den eski oyun sürümlerinin save'leri okunmaz: sayfa oyunu güncelleyip tekrar kaydetmeni ister (v17.1, sayfanın okuduğu yeni hesap alanları ekledi). v17.1'den yeni bir sürümün save'i bir uyarı alır; rehber o zaman, o sürüme göre güncellenene kadar bazı upgrade'leri ve gem listesinin tamamını göstermez.

### Gizlilik

- Save yalnızca senin tarayıcında çözülür ve okunur. Hiçbir yere gönderilmez ve sayfa onu saklamaz: sayfayı yenilersen save gider.
- Kişisel alanlar çözümün hemen ardından, başka hiçbir şey save'e bakmadan önce atılır: oyuncu adı, cihaz kimliği, hesap durumu alanları, hesap oluşturma tarihi ve preset'lere yazdığın isimler.
- Bir `.reg` dışa aktarımı, `user.reg` ya da Mac'teki `.plist` oturum token'ları gibi başka değerler de içerir. Sayfa bunlardan yalnızca save değerini okur, ama Windows'ta PowerShell komutu daha iyi yoldur: registry'den save'den başka bir şey çıkmaz. Bu dosyaları kimseyle paylaşma.

### Ne gösterir

- **Durum.** Şu anki ve en iyi dalga, save'in kaydettiği saatlik altın, enerji ve exp, bakiyelerin.
- **Seni tutan.** Tek bir kart: bekleyen ucuz ve güçlü bir alım, takımının çoğunun ait olduğu hero sınıfının hasarını kesen bir düşman kalkanı ya da sonraki dalgalar için düpedüz yetersiz hasar.
- **Şimdi al.** Her para birimi için, bakiyen artı bir saatlik ya da bir günlük gelirle (save'de o para birimi için saatlik oran yoksa yalnızca bakiyenle) alınacak upgrade'ler; maliyet başına kazanılan dalgaya göre seçilir, kazanılan dalgaya göre listelenir. Listenin üstünden "1 saat" ile "1 gün" arasında geçiş yaparsın.
- **Sonraki hedefler.** En iyi dalgandan 100 fazlası ve bir sonraki tam bin: her birinin gerektirdiği hasar çarpanı ve alım listelerinin bunu karşılayıp karşılamadığı.
- **Hesaba katılmayanlar.** Rehberin modellemediği sistemler, sayfada listelenir.
- **Şimdi ne yapmalı.** Şu anki haritada oynadığın takım: haritanın koşu başında yüklediği preset (yüklemiyorsa seçtiğin hedef için en iyi kayıtlı presetin). Takımdaki her hero için sonraki adımlar:
  - sonraki milestone seviyesi ve o seviyelerin altın maliyeti;
  - bir sinerji kademesi ya da combat style açan sonraki rank;
  - sonraki mastery seviyesi ve gerektirdiği rank.

  Her adım hasarı, altını, enerjiyi ya da exp'i ne kadar artırdığını gösterir (listenin üstünden seçilir). Rakam, hesabın kayıtlı koşunun dalgasındaki tahminidir; takım kurucunun çalıştırdığı simülasyon burada yoktur. Öldürmelerin çoğu birden çok vuruş alıyorsa bir not oyundan sapabileceğini söyler. Henüz atamayacağın adımlar (rank'e ulaşılmamış, altın bakiyenin üstünde) en sonda gelir. Adımların altında: ascension'ın her şartında nerede durduğun (hero rank'lerinin toplamı, rank 5.000'e ulaşmış hero sayısı, hero'nun kendi rank'i, aynı anda kaç ascend edilmiş hero'nun bekleyebileceği), ardından yıldızları ve ilerlemeleriyle haftalık görevlerin.

### Varsayımlar ve sınırlar

- "Kazanılan dalga" rakamları, en iyi dalganda hasar sınırında olduğunu, yani seni durduranın düşman HP'si olduğunu varsayar. HP atlama şansı ortalama etkisiyle hesaplanır.
- Alım listeleri altın harcamayı hiçbir zaman önermez: altın hero seviyelerine (ve modellenmeyen liderlik ikonlarına) harcanır, değeri altın çarpanı ve seviye maliyeti upgrade'leri üzerinden görünür. "Şimdi ne yapmalı", bir milestone'un hero seviyelerinin altınını maliyet olarak gösterir.
- Modellenmeyenler: runeler, rune master upgrade'leri, harita perk'leri ve yerleşim slotları, hero attribute'ları ve ascension, büyüler, liderlik ikonları, workshop, otomasyon, dalga perk'leri, kritik ve saldırı hızı (hero başına durum ister), gelir upgrade'leri (etkileri dolaylıdır), supreme tech bonus hücreleri (tech upgrade'lerinin girdisi, tek başına hiç önerilmez) ve düşman kalkanlarının sayısal etkisi (kart yalnızca uyarır).

## Siteyi çalıştırma

Node.js 22 veya daha yenisi gerekir.

```bash
npm install
npm run dev
```

Vite'ın yazdığı adresi tarayıcıda aç. `npm run build` tür denetimi yapıp üretim paketini oluşturur, `npm run preview` onu sunar. Paket göreli yollar kullanır; bu yüzden bir GitHub Pages proje sitesi de dahil herhangi bir klasörden çalışır. Upgrade rehberi, açtığında yüklenen ayrı bir parçadır; yüklenemezse (örneğin sayfa açıkken site güncellendiyse) sayfa yenilemeyi önerir.

### Sürekli entegrasyon ve GitHub Pages

- `.github/workflows/ci.yml`, `master` dalına yapılan push'larda ve pull request'lerde Windows üzerinde Node 22 ve .NET 8 SDK ile çalışır: `npm ci`, `npm run build`, `npm test` ve `npm run check:public`. Oyuna ya da yerel araştırma dosyalarına ihtiyaç duyan testler orada atlanır.
- `.github/workflows/pages.yml` siteyi derleyip `master`'a her push'ta GitHub Pages'e yükler (elle de çalıştırılabilir: Actions → Deploy to GitHub Pages → Run workflow). Depo ayarlarında Pages "GitHub Actions" olarak ayarlıdır.

Depo, sitenin ihtiyaç duyduğu veri ve görselleri (`src/data/game-data.json`, `src/data/map-data.json`, `src/data/upgrade-data.json` ve `public/game-assets/` altındaki görseller) içerir; uygulamayı çalıştırmak ya da geliştirmek için oyunun kurulu olması gerekmez.

`src/data/combat-style-priors.json` ise farklıdır: tek bir oyuncunun oyun içi preset'lerinden (hangi hero için hangi rank'te hangi combat style'ın seçildiği) türetilmiş sezgisel bir veridir. Yalnızca takım aramasına başlangıç takımlarından birini veren eski puanlama kodu için bir ipucudur; aramanın kendisi style'ları oyunun formülleriyle seçer. Doğrulanmış oyun dengesi verisi değildir.

## Oyun verisini yenileme

Veri, senin kendi Steam kopyandan, salt okunur olarak üretilir. Oyun klasörü, registry ve save dosyaların hiçbir zaman değiştirilmez. Oyun güncellendiğinde veriyi şu komutla yeniden üretebilirsin:

```bash
npm run game:sync
```

Komut kurulu oyunu bulur (Steam kütüphanesi, app id 2897580), oyunun `IdleHeroTD_Data` klasörünü (yaklaşık 110 MB) `forensics/snapshots/<build>/` altına kopyalayıp kopyayı SHA-256 ile doğrular, veriyi bu kopyadan çıkarır, kontrol eder, `src/data/game-data.json` dosyasını yazar ve önceki dosyaya göre nelerin değiştiğini `forensics/reports/` altına bir rapor olarak yazar. Aynı çalıştırma hero ve harita görsellerini, para birimi ikonlarını, harita geometrisini ve upgrade ağaçlarının hücrelerini de bu kopyadan çıkarır; `src/data/map-data.json` ve `src/data/upgrade-data.json` dosyalarını yazar ve `public/game-assets/` içindeki görselleri oyun verisiyle birlikte değiştirir. Kontrollerden biri başarısız olursa mevcut veri dosyalarına ve görsellere dokunulmaz.

Bu adım için gerekenler (yalnızca Windows):

- Steam üzerinden kurulu oyun.
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0). `tools/GameIl` altındaki küçük IL aracını derler.
- UnityPy kurulu bir sanal ortamı (`.venv`) olan Python 3.12:

  ```bash
  python -m venv .venv
  .venv\Scripts\pip install "UnityPy[ttgen]"
  ```

Oyun otomatik bulunamazsa (örneğin özel bir konumdaysa) `IDLEHERO_GAME_DIR` ortam değişkeniyle yolunu ver. Kurulum klasörü, `SteamBuild\Windows` klasörü ya da `IdleHeroTD_Data` klasörü olabilir:

```powershell
$env:IDLEHERO_GAME_DIR = 'D:\Games\Idle Hero TD'
npm run game:sync
```

`forensics/` yerel çalışma alanıdır (snapshot'lar, ara çıktılar, raporlar). Git'e alınmaz, yayınlanmaz.

### Oyun güncellendikten sonra: yeni build'i inceleme

`game:sync` yalnızca `pipeline/expectations.json` dosyasında kayıtlı oyun build'inin verisini yayınlar. Oyun güncellendikten sonra `unreviewed build` hatasıyla durur ve `src/data/game-data.json`, `src/data/map-data.json`, `src/data/upgrade-data.json` ile `public/game-assets/` içine dokunmaz; yeni build'in ara dosyaları `forensics/work/<buildGuid>/` altında kalır. Harita adımı (görseller, yerleşim noktaları, düşman yolları ve hero menzilleri) ve ondan sonraki upgrade adımı ancak oyun verisi kontrollerden geçtikten sonra başlar; bu yüzden onların ara dosyaları (`raw-maps.json`, `assets/`, `raw-upgrades.json`) o klasörde yalnızca build kabul edildikten sonra görünür. Yeni bir build'de ilk çalıştırma bunları hiç üretmez; hero menzil formülünün 4. adımda elle yeniden kontrol edilmesinin nedeni budur.

Oyun kodundaki sınıf ve metot adları obfuscate edilmiştir ve her build'de değişir; `pipeline/` içindeki tablolar bu adları kanıtlarında aktarır. Önce bu kanıtı taşı:

- **Metotları eşle.** `dotnet tools/GameIl/bin/Release/net8.0/GameIl.dll il-map --old <eski Assembly-CSharp.dll> --new <yeni Assembly-CSharp.dll> --out forensics/work/<buildGuid>/il-map-all.json`, incelenmiş build'in metotlarını gövdelerine göre yeni build'e eşler. Her eski ad bir durum alır: `identical` (gövde aynı, çağırdığı her metodun gövdesi de), `calleesChanged`, `changed` (en yakın adaylarıyla), `ambiguous`, `missing` ya da `uncalled` (obfuscator'ın kullanılmayan kopyalarından biri); yeni adı bilinen bir alan `field` alır.
- **Tabloların neyi alıntıladığını gör.** `npm run il:evidence -- list --out <refs.txt>` tabloların alıntıladığı her adı listeler; `il-map --methods <refs.txt>` yalnız bunları eşler; `npm run il:evidence -- report --map <harita.json> --out <rapor.md>` her tablo için bir kişinin bakması gereken adları listeler, `calleesChanged` olanları ulaştıkları değişmiş metoda göre gruplar.
- **Yeni build'i dök.** `npm run il:evidence -- dump --map <il-map-all.json> --new-build <buildGuid>` her araştırma `il/` klasörünü (`forensics/research/` altında `il/`'i `BUILD` dosyası tutan her klasör) `il.<eski build>/` adına taşır ve yeni build'in metotlarını IL'e dayalı testler için yeni bir `il/` klasörüne döker. Her döküm başarılı olana kadar yeni `il/`, `BUILD` yerine bir `FROM` dosyası tutar (okuduğu klasör ve yeni build); ikinci bir koşu oradan devam eder. Haritanın yerleştiremediği eski dökümler bir uyarıyla biter. Harita, eski build'in snapshot'ından ve yeni build için yapılmış olmalıdır.
- **Onayla ve yeniden yaz.** Haritanın kendiliğinden taşımadığı her ad için eski ve yeni IL'i oku, yeni adı bir onay dosyasına yaz (`{ "<eski ad>": "<yeni ad>" }`); `GameIl member --assembly <dll> --name <Tip::ad>` bir adın metot mu, alan mı, hiçbiri mi olduğunu söyler. `npm run il:evidence -- remap --map <harita.json> --confirmed <dosya> --new-build <buildGuid> --dry-run` hâlâ engel olanları listeler ve hiçbir şey yazmaz. `--dry-run` olmadan bütün tabloları bir kerede (adlar ve `buildGuid`) yeniden yazar; açık bir ad varken, bir tablo eski build'de değilken ya da bir tablo haritanın bilmediği, System, UnityEngine ve CodeStage dışında bir ref alıntılarken (`BigDouble::xyz` gibi kısa bir ad) reddeder. Orijinaller önce `forensics/backups/<zaman>-remap/` altına kopyalanır; bir değiştirme başarısız olursa oradan geri yüklenir.

Yalnızca `identical` metotlar ve adıyla ya da yeriyle eşlenen alanlar kendiliğinden taşınır. `il-map` çağıranlara bakmaz: gövdesi aynı bir metot yeni yerlerden çağrılıyor olabilir; bu yüzden bir amount'un nerede kullanıldığına dair kanıt çağıranlarda yeniden okunur. Ardından offset'leri ve anlamı yeni dökümlere karşı incele (2., 5. ve 10. adımlar). Yeni build'i inceleyip kabul etmek için:

1. `forensics/reports/game-data-diff-<buildGuid>.md` değişiklik raporunu oku. Rapor amount değişikliklerini; eklenen ve çıkan hero, synergy ve milestone'ları; hero stat, milestone seviyesi, rank seçeneği, combat style ve synergy slot/rank değişikliklerini ve doğrulama hatalarını listeler.
2. Yeni build'in iki amount metodunun ve çağırdıkları her yardımcı metodun IL'ini dök; `pipeline/neutral-context.json` içindeki her `why` gerekçesini bu IL'e göre yeniden kontrol et (nötr değer yeni kodda hâlâ "yeni hesap, hiçbir bonus yok" mu?). GameIl, `npm test` ya da `game:sync` çalışınca derlenir:

   ```powershell
   dotnet tools/GameIl/bin/Release/net8.0/GameIl.dll dump-il `
     --assembly forensics/snapshots/<buildGuid>/IdleHeroTD_Data/Managed/Assembly-CSharp.dll `
     --index forensics/work/<buildGuid>/index.json --method synergy --out forensics/work/il/synergy.txt
   ```

   Milestone metodu için `--method milestone`, bir yardımcı metot için (`--index`/`--method` yerine) `--method-name <Tip::ad>` kullan.
3. Yeni golden değerleri bu IL'den elle okuyup `analysis/effect-amount-golden.json` dosyasına yeni bir bölüm olarak yaz. Bunları asla `GameIl amounts` ya da `eval` çıktısından kopyalama: golden dosyası o aracı denetleyen şeydir.
4. Hero menzil formülünü elle yeniden kontrol et. `scripts/hero_range.py`, bir hero'nun bonussuz menzilini `BASE_RANGE * baseRangeRatio * (1 + RARITY_RANGE_STEP * (heroRarity - 1))` olarak hesaplar; `BASE_RANGE = 4` ve `RARITY_RANGE_STEP = 0.02`. İkisi de oyunun IL'inden elle okunmuş sabitlerdir ve yeni bir build'e karşı hiçbir şey onları denetlemez. Menzil metodu hero sınıfındadır: `baseRangeRatio` ve `heroRarity` alanlarını okur ve hero'nun `range` alanını yazan metot onu çağırır (obfuscator onun çağrılmayan, anlamsız sabitli kopyalarını da üretir; onları yok say). Adım 2'deki gibi `--method-name <Tip::ad>` ve `--out forensics/work/il/hero-range.txt` ile dök ve şunları kontrol et:

   - ilk çarpan ve rarity adımı hâlâ `4` ve `0.02` mi;
   - metodun menzile eklediği geri kalan her şey yeni bir hesap için hâlâ 0 mı (milestone'lardan, combat style'lardan, prestige'den, tech'ten ve rune'lardan gelen global menzil; hero'nun kendi milestone'ları, rank'i ve combat style'ı; harita perk'leri ve yerleşim bonusu; skill'ler ve büyüler) ve menzile hâlâ `(1 + bonuslar)` olarak mı giriyor, yeni bir çarpan olarak değil.

   Formül değiştiyse `hero_range.py` ve `tests/hero-range.test.mjs` dosyalarını güncelle. O test beklenen değerlerini aynı formülden hesaplar, bu yüzden oyundaki bir değişikliği fark edemez.
5. `pipeline/upgrade-model.json` dosyasını yeni build'in IL'ine karşı yeniden kontrol et: her kayıt `evidence` / `il` alanlarında okunduğu metodu ve IL offset'ini verir; `tests/upgrade-model.test.mjs` içindeki IL'e dayalı testler bu offset'leri `forensics/research/` altındaki IL dökümlerinden yeniden okur (önce yeni build'in metotlarını oraya dök ve build guid'ini yanlarındaki `il/BUILD` dosyasına yaz; testler başka bir build'in dökümlerini reddeder). Ardından modelin `buildGuid` alanını yeni build'e çevir; o zamana kadar `game:sync` upgrade verisini reddeder. Rehberin hasar ya da altın upgrade'lerini dışarıda bıraktığı bir ağaca eklenen yeni upgrade de aynı kapıyı (`outOfScope`) alır.
6. `pipeline/expectations.json` dosyasını güncelle: `buildGuid`, `steamBuildId`, `label` (oyunun kendi sürüm sayısı, o build'in yazdığı bir save'de `lastVersionPlayed` alanında duran: oyun sürüm metnini bu sayıya çevirir; metni "17.10" olan v17.1 bu yüzden 17.1 yazar), `unityVersion`, sayılar (`heroCount`, `synergyCount`, `ownedSynergyCount`, `milestoneLevelCount`, `combatStyleCellCount`, `mapCount`, `placementsPerMap`, `heroArtCount`) ve `upgradeCellCounts` (upgrade ağacı başına hücre sayısı).
7. Yeni build'i oyun build'lerine bağlı testlere ekle. Bu testler her build'in değerlerini yan yana tutar (`tests/helpers/env.mjs` içindeki `PINNED_BUILDS`) ve bir build'in kontrollerini o build'in snapshot'ı varsa çalıştırır; bu yüzden expectations değişmeden önce de sonra da geçerler: build'in etiketini ve guid'ini oraya, değerlerini `tests/gameil-index.test.mjs` (roller ve amount metotları), `tests/gameil-amounts.test.mjs` (3. adımın golden bölümü), `tests/extract-master.test.mjs` ve `tests/extract-upgrade-data.test.mjs` dosyalarına ekle. `tests/extract-map-assets.test.mjs`, `tests/hero-range.test.mjs` ve `tests/game-sync.test.mjs` `pipeline/expectations.json` dosyasındaki build'i izler.
8. `npm run game:sync` komutunu yeniden, ardından `npm test` komutunu çalıştır. Aynı çalıştırma `src/data/upgrade-data.json` dosyasını ve para birimi ikonlarını yeniden yazar; bir ağacın hücre sayısı `upgradeCellCounts` ile uyuşmazsa ya da bir model upgrade'inin hücresi yoksa durur. Oyunda harita çıkarıcının listelemediği bir harita varsa (`scripts/extract-map-assets.py` içindeki `MAP_KEYS`), on yerleşim işaretçisi bulunamayan bir harita resmi ya da sınırı aşan bir kalibrasyon varsa çıkarıcı hata verip durur; nedeni düzelt, bir kontrolü asla gevşetme.
9. Oyunun örnek takımlarını (takım puanlaması için test vakaları) `.venv\Scripts\python.exe -I -B scripts/extract-recommended-teams.py --snapshot forensics/snapshots/<buildGuid> --index forensics/work/<buildGuid>/index.json --game-data src/data/game-data.json --map-data src/data/map-data.json --out analysis/game-recommended-teams.json` komutuyla yeniden çıkar, o dosyadaki değişikliği incele (hero'lar, yerler, hedefler, `unparsed` listesi) ve her örnek panelin preset'ini yüklemeden önce kontrol ettiği hero sayılarını panelin kodundan okuyup `tests/recommended-teams.test.mjs` dosyasına yaz; o zamana kadar bu testler başarısız olur.
10. Takım kurucunun `pipeline/team-model/` içindeki tablolarını yeni build'in IL'ine karşı yeniden kontrol et. Upgrade modelinde olduğu gibi oradaki her sabit, `evidence` alanında okunduğu metodu ve IL offset'ini verir; bu metotları yeniden dök, karşılaştır, tabloları ve `buildGuid` alanlarını güncelle. Hesap tabloları (`goals-account-*.json`) IL dökümlerinden yerel bir scriptle yeniden üretilir ve aynı incelemeyi ister.

Yeni bir build'in getirebileceği iki durak:

- `GameIl index`, bir rol iki sınıfla eşleşince durur. Oyunun gerçekten kullandığı sınıfı bul (sahnede etkin olan panel ve onu açan kod), `tools/GameIl/Roles.cs` içinde rolün imzasını yalnız öteki sınıfta olan bir alanla daralt (`Without`) ve ikisini birlikte tutan bir fixture varyantı ekle. v17.1 bunu iki kez gerektirdi: hücreleri `upgCategory` ekleyen, henüz açılmamış ikinci bir araştırma paneli var ve mastery hücreleri gems hücrelerinin dalga şartı alanlarını kazandı.
- Çıkarıcılar `data.unity3d` dosyasını tek bir Unity sürümü için üretilen type tree'lerle okur: oyunun MonoBehaviour'larını taşıyan dosyaların sürümü. Oyun klasöründeki başka dosyalar (Unity'nin yerleşik kaynakları, Addressables paketleri) başka sürümler taşıyabilir; okunan dosyalar arasında iki sürüm olması hatadır.

Bir veri güncellemesinin eski puanlama motorunun seçimlerini nasıl değiştirdiğini görmek için o motoru iki veri dosyasıyla çalıştırıp karşılaştırma raporu yazabilirsin. Yalnız eski motoru çalıştırır (takım aramasına başlangıç takımlarından birini veren motor), takım aramasını değil:

```bash
npm run analysis:compare -- --before <eski.json> --after <yeni.json> --title "Karşılaştırmam" --out rapor.md
```

## Save scriptleri

```bash
npm run save:decode                          # registry değerini okur (salt okunur)
npm run save:decode -- <dosya.reg ya da dosya.txt>
npm run save:decode -- [<dosya>] --out <dosya.json>
```

`npm run save:decode`, v17 save'ini upgrade rehberinin kullandığı kodla (`src/lib/save/decode.ts`) çözer, kişisel alanları ve yazdığın isimleri atar ve `forensics/NewUserData.v17.json` dosyasını yazar. Ya registry değerini (`reg.exe query`, salt okunur, save değerinden başka bir şey istenmez) ya da verdiğin bir `.reg` dışa aktarımını ya da `.txt` dosyasını okur. Çıktı hiçbir zaman yayınlanmayan `forensics/` altında kalır.

`npm run save:heroes` (`scripts/extract-save-heroes.mjs`) bu dosyayı aynı save koduyla okur ve hero'ları ile harita preset'lerini adlarıyla `forensics/NewUserData.heroes.json` dosyasına yazar. Bir hero'nun rank'i, sırası hero kimliği olan `listHeroDataPrefabs` listesinden gelir; çıktıya hiçbir kişisel alan geçmez, girdi ve çıktı `forensics/` altında kalır. `npm run game:sync-combat-styles` bu dosyadan `src/data/combat-style-priors.json` dosyasını üretir; v17 save'inden gelmeyen bir hero listesini reddeder.

## Testler

```bash
npm test
```

Bu komut `tests/` altında Node'un test çalıştırıcısını çalıştırır. Node.js 22 ve [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) gerekir: C# araç testleri `dotnet build` ile küçük fixture derlemeleri üretir, SDK yoksa başarısız olur.

Oyun snapshot'ına ya da yerel `forensics/` dosyalarına (eski oyun dosyaları, baseline'lar, Python `.venv`) ihtiyaç duyan testler bu dosyalar yoksa otomatik olarak atlanır, başarısız olmaz. Kurulu oyuna karşı çalışan iki test ise isteğe bağlıdır ve açıkça etkinleştirmedikçe atlanır. Bunları kendi oyun kopyanda çalıştırmak için:

```powershell
$env:IDLEHERO_REAL_TESTS = '1'
npm test
```

CI'da (`CI` ortam değişkeni tanımlıyken) sıkı süre bütçeli birkaç test atlanır, çünkü paylaşılan makinelerin hızı değişir; bu testler yerelde çalışır.

`npm run check:public`, commit'e girecek dosyaları tarar ve yayınlanmaması gereken bir şey (kişisel veri, token, oyun ikili dosyaları) bulursa hata verir.

## Teşekkürler

Idle Hero TD için başka topluluk araçları bizden önce vardı ve bu proje onlardan çok şey öğrendi. Verimizi onlarınkiyle karşılaştırdık (bu sitedeki her değer yine oyunun kendisinden okunuyor) ve özellikleri sıradaki işler için fikir verdi. Onlardan hiçbir kod ya da veri kopyalanmadı.

- [Hero Team Lab](https://jeremyplusplus.github.io/hero-team-lab/), Jerbears (JeremyPlusPlus)
- [Idle Hero Tools](https://ihtd-tools.pages.dev/) (Team Optimizer, Upgrade Lab, Rank Calculator), gba; ve önceki [Team Optimizer](https://idle-hero-td.pages.dev/optimizer)
- [IHTDData](https://princeandrew01.github.io/IHTDData/), Asingh, Twilkey ve Datum47
- rün hesaplama tabloları: [Aqiu](https://docs.google.com/spreadsheets/d/1URfigQAuJ8wuCq0w_ngNJ92xajtSbJ96dz3zl6Wu47k) ve [PichuYang](https://docs.google.com/spreadsheets/d/10xdC9rl5x_fI3SObpMpaReSuCmZONbasO_WSQDXFiBQ)

## Sorumluluk reddi

Bu, resmi olmayan bir hayran projesidir. **Swell Games ile bağlantısı yoktur; onlar tarafından onaylanmamış ya da desteklenmemiştir.**

Idle Hero TD'nin kendisi, verisi, içindeki isimler ve görselleri Swell Games'e aittir. Oyun türevi içerik MIT lisansının kapsamında değildir: `src/data/` altındaki veriler, `analysis/effect-amount-golden.json`, `analysis/game-recommended-teams.json`, `pipeline/team-model/`, `pipeline/neutral-context.json`, `pipeline/expectations.json`, `pipeline/upgrade-model.json`, belgelerde aktarılan oyun bilgileri ve oyun görselleri; bkz. [NOTICE](NOTICE). Proje oyunu ya da save dosyalarını hiçbir zaman değiştirmez. Hak sahibiysen ve bir içeriğin kaldırılmasını istiyorsan bir issue aç; içerik kaldırılır.

## Lisans

Projenin kendi kodu ve belgeleri [MIT Lisansı](LICENSE) ile yayınlanır. Oyun türevi veriler ve görseller, [NOTICE](NOTICE) dosyasında anlatıldığı gibi kapsam dışındadır.
