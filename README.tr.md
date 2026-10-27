# Idle Hero TD Team Builder

[English](README.md)

**Idle Hero TD** için hayran yapımı bir takım kurucu. Hero rank'ini, bir milestone seviyesini, kullanabildiğin en yüksek hero rank'ini ve öne çıkarmak istediğin etkiyi (hasar, altın, enerji vb.) seç. Uygulama 10 slotluk bir preset önerir ve neden seçildiğini açıklar: hangi synergy'leri açtığını, hero'ların taban statlarının ve milestone'larının nasıl uyduğunu, combat style'ların nasıl denk geldiğini gösterir.

Site önce masaüstü tarayıcı için tasarlandı, backend yok ve tamamen oyundan çıkarılmış hazır bir JSON veri setiyle çalışır.

Bir upgrade rehberi (kendi save'ine göre sıradaki upgrade'in ne olduğunu söyleyen araç) planlanıyor. Henüz uygulamanın parçası değil.

## Siteyi çalıştırma

Node.js 22 veya daha yenisi gerekir.

```bash
npm install
npm run dev
```

Vite'ın yazdığı adresi tarayıcıda aç. `npm run build` tür denetimi yapıp üretim paketini oluşturur, `npm run preview` onu sunar.

Depo, sitenin ihtiyaç duyduğu oyun verisini (`src/data/game-data.json`) içerir; uygulamayı çalıştırmak ya da geliştirmek için oyunun kurulu olması gerekmez.

`src/data/combat-style-priors.json` ise farklıdır: tek bir oyuncunun oyun içi preset'lerinden (hangi hero için hangi rank'te hangi combat style'ın seçildiği) türetilmiş sezgisel bir veridir. Uygulama onu yalnızca combat style'ı tahmin ederken ipucu olarak kullanır. Doğrulanmış oyun dengesi verisi değildir.

## Oyun verisini yenileme

Veri, senin kendi Steam kopyandan, salt okunur olarak üretilir. Oyun klasörü, registry ve save dosyaların hiçbir zaman değiştirilmez. Oyun güncellendiğinde veriyi şu komutla yeniden üretebilirsin:

```bash
npm run game:sync
```

Komut kurulu oyunu bulur (Steam kütüphanesi, app id 2897580), oyunun `IdleHeroTD_Data` klasörünü (yaklaşık 110 MB) `forensics/snapshots/<build>/` altına kopyalayıp kopyayı SHA-256 ile doğrular, veriyi bu kopyadan çıkarır, kontrol eder, `src/data/game-data.json` dosyasını yazar ve önceki dosyaya göre nelerin değiştiğini `forensics/reports/` altına bir rapor olarak yazar. Kontrollerden biri başarısız olursa mevcut veri dosyasına dokunulmaz.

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

`game:sync` yalnızca `pipeline/expectations.json` dosyasında kayıtlı oyun build'inin verisini yayınlar. Oyun güncellendikten sonra `unreviewed build` hatasıyla durur ve `src/data/game-data.json` dosyasına dokunmaz; yeni build'in ara dosyaları `forensics/work/<buildGuid>/` altında kalır. Yeni build'i inceleyip kabul etmek için:

1. `forensics/reports/game-data-diff-<buildGuid>.md` değişiklik raporunu oku. Rapor amount değişikliklerini; eklenen ve çıkan hero, synergy ve milestone'ları; hero stat, milestone seviyesi, rank seçeneği, combat style ve synergy slot/rank değişikliklerini ve doğrulama hatalarını listeler.
2. Yeni build'in iki amount metodunun ve çağırdıkları her yardımcı metodun IL'ini dök; `pipeline/neutral-context.json` içindeki her `why` gerekçesini bu IL'e göre yeniden kontrol et (nötr değer yeni kodda hâlâ "yeni hesap, hiçbir bonus yok" mu?). GameIl, `npm test` ya da `game:sync` çalışınca derlenir:

   ```powershell
   dotnet tools/GameIl/bin/Release/net8.0/GameIl.dll dump-il `
     --assembly forensics/snapshots/<buildGuid>/IdleHeroTD_Data/Managed/Assembly-CSharp.dll `
     --index forensics/work/<buildGuid>/index.json --method synergy --out forensics/work/il/synergy.txt
   ```

   Milestone metodu için `--method milestone`, bir yardımcı metot için (`--index`/`--method` yerine) `--method-name <Tip::ad>` kullan.
3. Yeni golden değerleri bu IL'den elle okuyup `analysis/effect-amount-golden.json` dosyasına yeni bir bölüm olarak yaz. Bunları asla `GameIl amounts` ya da `eval` çıktısından kopyalama: golden dosyası o aracı denetleyen şeydir.
4. `pipeline/expectations.json` dosyasını güncelle: `buildGuid`, `steamBuildId`, `label`, `unityVersion` ve sayılar (`heroCount`, `synergyCount`, `milestoneLevelCount`, `combatStyleCellCount`).
5. Tek bir build'e bağlı testleri güncelle (`tests/gameil-index.test.mjs` içindeki rol ve metot adları, `tests/gameil-amounts.test.mjs` içindeki golden build, `tests/extract-master.test.mjs`, `tests/game-sync.test.mjs` içindeki build'e özel kontroller). Bu testler yalnızca `pipeline/expectations.json` dosyasındaki build'in snapshot'ı üzerinde çalışır.
6. `npm run game:sync` komutunu yeniden, ardından `npm test` komutunu çalıştır.

Bir veri güncellemesinin önerileri nasıl değiştirdiğini görmek için motoru iki veri dosyasıyla çalıştırıp karşılaştırma raporu yazabilirsin:

```bash
npm run analysis:compare -- --before <eski.json> --after <yeni.json> --title "Karşılaştırmam" --out rapor.md
```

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

`npm run check:public`, commit'e girecek dosyaları tarar ve yayınlanmaması gereken bir şey (kişisel veri, token, oyun ikili dosyaları) bulursa hata verir.

## Sorumluluk reddi

Bu, resmi olmayan bir hayran projesidir. **Swell Games ile bağlantısı yoktur; onlar tarafından onaylanmamış ya da desteklenmemiştir.**

Idle Hero TD'nin kendisi, verisi, içindeki isimler ve görselleri Swell Games'e aittir. Oyun türevi içerik MIT lisansının kapsamında değildir: `src/data/` altındaki veriler, `analysis/effect-amount-golden.json`, `pipeline/neutral-context.json`, `pipeline/expectations.json`, belgelerde aktarılan oyun bilgileri ve oyun görselleri; bkz. [NOTICE](NOTICE). Proje oyunu ya da save dosyalarını hiçbir zaman değiştirmez. Hak sahibiysen ve bir içeriğin kaldırılmasını istiyorsan bir issue aç; içerik kaldırılır.

## Lisans

Projenin kendi kodu ve belgeleri [MIT Lisansı](LICENSE) ile yayınlanır. Oyun türevi veriler ve görseller, [NOTICE](NOTICE) dosyasında anlatıldığı gibi kapsam dışındadır.
