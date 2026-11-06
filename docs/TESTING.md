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
- [x] ✅ Kolonnā Name nav lielas atkāpes.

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
- [x] ✅ Meklējot cilnēs redzams arī atrasto skaits: **1072 (65)**.
- [x] ✅ Vairāku rindu darbības ar labo klikšķi: Kopēt ceļus, Ignorēt, Noņemt atlasi.
- [ ] 🔧 Atzīmēšana bez izvēles rūtiņām (tās pārbīdīja rindas): klikšķis atzīmē, Ctrl+klikšķis pievieno vai noņem, Shift+klikšķis atzīmē diapazonu.

## 3. Apps & Games
- [x] ✅ Filtri, F5 atgriež pēdējā lapā, reģistra darbības, cilnes, kolonnas.
- [x] ✅ Installed un Games rāda izmērus.
- [x] ✅ Windows Apps: izmēri, kārtošana, izdevējs (dažām pakotnēm to nav).
- [x] ✅ **Games**: tikai pašu spēļu mapes.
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
- [x] ✅ Lielas mapes vairs nepaliek tukšas (piem. AppData 49 GB). Agrāk detaļu limitu iztērēja mapes, kas tika apstaigātas pirmās (`.cargo`, `.codeium`…). Tagad vispirms izmēra visu, un tad patur 60 000 lielākos blokus, lai kur tie atrastos. Sīkumi apvienoti vienā blokā "… +N".

## 9. Safe Cleanup ⚠️
- [x] ✅ Viss pārbaudīts: cilnes, Ignore, Clean all ar izmēru, atkritne, brīdinājums. Package Cache, SLCache un MSOCache nav sarakstā.

## 10. Settings
- [x] ✅ Tēmas, akcents, blīvums, valodas pārslēgšana, valodu mapes atvēršana.
- [x] ✅ **Pašu valodas fails**: tavs `cheburek..json` netika ielādēts, jo nosaukumā ir punkts. Tagad punkti ir atļauti, un faili, kas saglabāti ar BOM (Notepad), arī tiek nolasīti. `en.template.json` vienmēr atjaunojas uz pašreizējo versiju (vecajam trūka ~170 atslēgu).
- [x] ✅ **Known publishers**: atveras ar vienu klikšķi un saglabājas.
- [x] ✅ "Update now" kļūdas vai statusa teksts ir savā rindā virs pogām, tāpēc pogas nepārbīdās.
- [ ] 🟡 Update now darbosies, kad GitHub repozitorijs būs gatavs (skat. zemāk).

## 11. Vispārīgi
- [x] ✅ Darbojas ātri, un ielādes ir normālas.
- [ ] 🟡 Instalētājs (`npx tauri build`): pārbaudīsim, kad viss pārējais būs gatavs.

---

## Vēlāk: lielākas lietas
- **Dashboard pārskats**: kopsavilkums (izmēri, skaiti), izmaiņas starp skenēšanām, pārvietotās mapes (symlink) izceltas un ar iespēju tās paslēpt.
- **Failu pārvaldnieka sadaļa** (kā Explorer): diski no skenēšanas, atpakaļ / uz priekšu / augšup / atjaunot, skati (saraksts, mazas un lielas ikonas), failu ikonas un attēlu priekšskatījumi, izmēri, īpašnieks, datumi, Windows konteksta izvēlne.
- **GitHub repozitorijs**: valodas, tiešsaistes identifikatori un noteikumi, versiju salīdzināšana. Atjauninājuma paziņojums augšējā joslā (pirms "Run as admin") ar saiti uz exe.
- **Jaunas valodas**: igauņu, lietuviešu, poļu, vācu, zviedru, norvēģu, ukraiņu, latgaļu u.c.
- **JKapps**: izstrādātājs JKapps, instalācija `Program Files\JKapps\DataFilesMagic`, Start izvēlnes mape JKapps.
