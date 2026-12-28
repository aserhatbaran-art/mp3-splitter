# MP3 Split & Convert

[Deutsch](README.md) | Türkçe

MP3 dosyalarını tarayıcıda parçalara bölen ve diğer ses dosyalarını MP3’e dönüştüren web uygulaması: <https://aserhatbaran-art.github.io/mp3-splitter/>

- **Gizlilik:** Dosya cihazından çıkmaz. Sunucu ve izleme yoktur.
- **Kayıpsız kesim:** MP3 dosyasındaki ses verileri kopyalanır, yeniden kodlanmaz.
- **Hassas:** Kesintisiz oynatmayı (gapless) destekleyen oynatıcılarda kesimler örnek düzeyinde doğrudur. Diğer oynatıcılar parçanın başında yaklaşık 0,1 saniye fazladan çalar.
- **İki dilli:** Almanca ve Türkçe. Dil sağ üstten değiştirilir; seçim yapılmazsa tarayıcının dili kullanılır.
- **Çevrimdışı:** PWA olarak yüklenebilir ve sonra internet olmadan çalışır.

## MP3’e dönüştürme

Başka bir ses dosyası aç, bit hızını seç (320, 256, 192 veya 128 kbit/s), MP3 dosyasını indir veya hemen parçalara böl. Başlık, sanatçı, albüm ve kapak aktarılır, bölüm işaretleri aktarılmaz.

- **Biçimler:** AAC içeren M4A/M4B, WAV, FLAC, OGG, Opus, WebM. Apple Lossless (ALAC), WMA, AIFF ve kopya korumalı dosyalar açılamaz.
- **Kalite:** MP3 her zaman kayıplıdır. 320 kbit/s ile özgün dosyadan farkı genellikle duyulmaz. Daha yüksek bit hızı, düşük kaliteli bir dosyayı iyileştirmez.
- **Tarayıcı:** WAV dışındaki dosyaların kodunu tarayıcı çözer (WebCodecs). Hangi biçimlerin açılabildiği tarayıcıya bağlıdır; en çok biçimi Chrome ve Edge destekler.

## Parçaları belirleme

- Dalga biçiminde elle: konuma tıkla, “Buradan böl” düğmesine bas, sınırları sürükle
- Her parçanın başlangıcını ve bitişini yaz, örneğin `1:02:03,5`, `62:03` veya `1 sa 2 dk 3 sn`
- Otomatik olarak eşit sürelere böl
- Otomatik olarak sessizliklerden böl
- Zaman listesinden (`0:00 Açılış`) veya CUE dosyasından
- MP3 dosyasındaki bölüm işaretlerinden

Tuşlar: boşluk tuşu oynatır, `T` bulunulan konumdan böler, ok tuşları konumu 1 saniye kaydırır (Shift ile 0,1 saniye), `Ctrl+Z` geri alır, `Ctrl` + fare tekerleği yakınlaştırır.

Başlık ve parça numarası her parçaya ayrı yazılır. Sanatçı, albüm ve kapak özgün dosyadan gelir.
