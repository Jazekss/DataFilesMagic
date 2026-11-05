# Testēšanas saraksts

**✅** darbojas · **🔧** salabots, pārbaudi vēlreiz · **🟡** vēl nav pārbaudīts · **⚠️** testē tikai uz nevajadzīgiem datiem

Žurnāls: `src-tauri\target\debug\data\logs\dfm-YYYY-MM-DD.log`. Punktiem ar 🔁 vajag **jaunu skenēšanu**.

---

## 1. Dashboard
- [x] ✅ Kartītes: pēdējā skenēšana, atbrīvojamā vieta, riska grupas, lielākās mapes un faili.
- [x] ✅ Diska aizpildījums augšējā joslā atjaunojas, mainot lapu un atgriežoties logā.
- [x] ✅ Konteksta izvēlne: Copy, Open folder, DirTree, Copy row, Search web, Move to other drive.
- [x] ✅ "Who owns…" logs: kolonnas, filtrs Application/Game, īpašnieka piešķiršana.
- [x] ✅ "Run scan" atver Scan lapu.
- [x] ✅ Export TXT un JSON.
- [ ] 🔧 Kolonnā Name vairs nav lielas atkāpes. Bultiņas vieta parādās tikai tad, ja kādai rindai ir apakšrindas.

## 2. Scan
- [x] ✅ Mērķu izvēle saglabājas.
- [x] ✅ Start, Pause/Resume, Cancel, "Show progress". Pauzes laikā nekas neraustās.
- [x] ✅ Cilnes: viens disks ir viena cilne, vairāki diski ir "All" un cilne katram diskam.
- [x] ✅ Otrā skenēšana ir ātrāka (kešatmiņa aizsargātajām mapēm).
- [x] ✅ Jaunās mapes ir iezīmētas ar NEW, un ir poga "Tikai jaunās (n)".
- [x] ✅ Meklētājs joslas vidū, rezultāti plakanā sarakstā.
- [x] ✅ Slēptās mapes: atzīme *slēpta* un izvēles rūtiņa "Slēptās (n)".
- [x] ✅ `$…` mapes diska saknē ir **RED / Windows**.
- [x] ✅ Group by Owner, konteksta izvēlne, Browse content.
- [ ] 🔧 Meklējot cilnēs redzams arī atrasto skaits: **1072 (65)**, atrastais ir treknrakstā.
- [ ] 🔧 **Vairāku rindu atzīmēšana** (arī AppData un Large Files):
  - klikšķis uz rindas atzīmē to, un pie Name parādās izvēles rūtiņas;
  - Ctrl+klikšķis vai rūtiņa pievieno vai noņem rindu, Shift+klikšķis atzīmē diapazonu;
  - labais klikšķis uz atzīmētajām rindām: Kopēt ceļus, Ignorēt (Scan, AppData), Noņemt atlasi.

## 3. Apps & Games
- [x] ✅ Filtri, F5 atgriež pēdējā lapā, reģistra darbības, cilnes, kolonnas.
- [x] ✅ Installed un Games rāda izmērus.
- [ ] 🔧 **Windows Apps**:
  - rāda izdevēju (no pakotnes sertifikāta, piem. "Microsoft Corporation");
  - kārtošana pēc kolonnām strādā. Iemesls bija vienādi nosaukumi (x64 un x86 pakotnes), kas sajauca rindas;
  - izmēri tiek mērīti fonā, tāpat kā citur.
- [ ] 🔧🔁 **Games**:
  - viena spēle ir viena rinda: `D:\Games\Stray` un `D:\Games\Stray\` vairs nav divreiz;
  - spēles apakšmapes (Witcher 3 `content`, `dlc`, `bin`…) vairs nav atsevišķas spēles;
  - `C:\Games` un `D:\Games` vairs nav spēles. Tava ieraksta `C:\Games` nosaukums "Games" deva īpašnieku visam, kas atrodas jebkurā mapē "Games". Tagad bibliotēkas mapes (ar vispārīgu nosaukumu vai ar citām spēlēm iekšā) nevienam īpašnieku nedod.
- [x] ✅ Atinstalēšana: atteicoties no admin tiesībām, rāda "administrator permission was not granted".
- [ ] 🟡 Instalētajā versijā: "Palaist kā admin" un "Vienmēr palaist kā administrators" (dev režīmā nestrādā).

## 4. Uninstall ⚠️
- [x] ✅ Viss pārbaudīts, arī UAC atteikums.

## 5. AppData
- [x] ✅ Cilnes, atlikumu krāsas, droša dzēšana, pārvietošana un atgriešana, atteikumi.

## 6. Unknown Folders
- [x] ✅ Assign owner, Ignore, Suggest, cilne "Personīgie dati", vairāku rindu darbības.

## 7. Large Files
- [x] ✅ Krāsas pa veidiem, kolonnu platums un pārvietošana, personīgie faili.

## 8. DirTree
- [x] ✅ Ligzdoti bloki, WizTree krāsas, vairāk detaļu.
- [ ] 🔧 Lielas mapes vairs nepaliek tukšas (piem. AppData 49 GB). Agrāk detaļu limitu iztērēja mapes, kas tika apstaigātas pirmās (`.cargo`, `.codeium`…). Tagad vispirms izmēra visu, un tad patur 60 000 lielākos blokus, lai kur tie atrastos. Sīkumi apvienoti vienā blokā "… +N".

## 9. Safe Cleanup ⚠️
- [x] ✅ Viss pārbaudīts: cilnes, Ignore, Clean all ar izmēru, atkritne, brīdinājums. Package Cache, SLCache un MSOCache nav sarakstā.

## 10. Settings
- [x] ✅ Tēmas, akcents, blīvums, valodas pārslēgšana, valodu mapes atvēršana.
- [ ] 🔧 **Pašu valodas fails**: tavs `cheburek..json` netika ielādēts, jo nosaukumā ir punkts. Tagad punkti ir atļauti, un faili, kas saglabāti ar BOM (Notepad), arī tiek nolasīti. `en.template.json` vienmēr atjaunojas uz pašreizējo versiju (vecajam trūka ~170 atslēgu).
- [ ] 🔧 **Known publishers**: ierakstu atver ar vienu klikšķi (agrāk vajadzēja dubultklikšķi).
- [ ] 🔧 "Update now" kļūdas vai statusa teksts ir savā rindā virs pogām, tāpēc pogas nepārbīdās.
- [ ] 🟡 Update now darbosies, kad GitHub repozitorijs būs gatavs (skat. zemāk).

## 11. Vispārīgi
- [x] ✅ Darbojas ātri, un ielādes ir normālas.
- [ ] 🟡 Instalētājs (`npx tauri build`): pārbaudīsim, kad viss pārējais būs gatavs.

---

## Vēlāk: lielākas lietas
- **Dashboard pārskats**: kopsavilkums (izmēri, skaiti), izmaiņas starp skenēšanām, pārvietotās mapes (symlink) izceltas un ar iespēju tās paslēpt.
- **Failu pārvaldnieka sadaļa** (kā Explorer): diski no skenēšanas, atpakaļ / uz priekšu / augšup / atjaunot, skati (saraksts, mazas un lielas ikonas), failu ikonas un attēlu priekšskatījumi, izmēri, īpašnieks, datumi, Windows konteksta izvēlne.
- **GitHub repozitorijs**: valodas, tiešsaistes identifikatori un noteikumi, versiju salīdzināšana. Atjauninājuma paziņojums augšējā joslā (pirms "Run as admin") ar saiti uz exe.
- **Jaunas valodas**: igauņu, lietuviešu, poļu, vācu, zviedru, norvēģu, ukraiņu u.c.
- **JKapps**: izstrādātājs JKapps, instalācija `Program Files\JKapps\DataFilesMagic`, Start izvēlnes mape JKapps.
