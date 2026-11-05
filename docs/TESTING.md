# Testēšanas saraksts

Apzīmējumi:
- **✅** pārbaudīts un darbojas;
- **🔧** salabots pēc tavām piezīmēm, pārbaudi vēlreiz;
- **🟡** vēl nav pārbaudīts;
- **⚠️** riskanta darbība, testē tikai uz nevajadzīgiem datiem;
- **💬** jautājums vai paskaidrojums, nekas nav jālabo.

Ja kaut kas nav kārtībā, uzraksti lapu un punktu, piemēram, "Apps 3.2 – Ollama joprojām portable". Pārējo es atradīšu žurnālā: `src-tauri\target\debug\data\logs\dfm-YYYY-MM-DD.log`.

> Dažām izmaiņām (slēptās mapes, personīgie faili, jaunās mapes) vajag **jaunu skenēšanu**, jo vecajā skenēšanas rezultātā šo datu vēl nav.

---

## 1. Dashboard
- [x] ✅ Kartītes rāda pēdējās skenēšanas datus: diska aizpildījumu un riska grupu izmērus.
	- Diska aizpildījumu rāda uzreiz zem top joslas nevis dashboard, bet rāda (pašu aizpildījumu būtu jārāda/jāatjaunina katru reizi, kad tiek atvērta aplikācija), rāda pēdējo skanēšanas laiku un potenicālo vietu ko var atbrīvot, bīstamo un aizsargāto un sarakstā lielākās mapes, lielākos failus un aizsargātos
	- 🔧 Diska aizpildījums augšējā joslā tagad atjaunojas, mainot lapu un atgriežoties logā, ne tikai startējot lietotni.
	- Konteksta izvēlne: visi copy darbojas, open forlder un dirtree darbojas, koēt visu rindu darbojas, assigne to app/game itkā atveras logi, nesapratu pagaidām kā darbojas, bet jā, atveras ar izvēlni, pārslēdzot no aplikācijas uz spēlēm nekas nemainās, choose from installed apps teksts neielien rindā (pirmais attēls) rāda kaut kādas simbolu virknes nosaukumu vietā, iespējams tas ir kaut kas no sistēmas vai kā, un arī neielien nosaukums visā sarakstā, mums te jāpārtaisa lai rāda šādi nosaukums, izstrādātājs un tad ceļš, to var nerādīt visu, lai viss rādās uz hover, meklēšana internetā strādā un move to other drive atveras
	- 🔧 "Who owns…" logs ir pārtaisīts:
		- logs ir platāks, un kolonnas ir **Nosaukums · Izdevējs · Ceļš**; garie teksti saīsināti, pilnais teksts redzams, uzbraucot ar peli;
		- Store pakotņu ID tagad rāda kā lasāmu nosaukumu ("11990MediaHub.SVGExplorer" kļūst par "SVG Explorer"), un tikai-GUID ieraksti ir paslēpti;
		- izvēle Application/Game tagad filtrē sarakstu: Game rāda tikai spēles, Application rāda pārējo.
	- 💬 Kā tas darbojas: izvēlies programmu, un mapei uzreiz tiek piešķirts šis īpašnieks. Izvēle tiek saglabāta un der arī nākamajām skenēšanām.
- [x] ✅ "Run scan" atver Scan lapu.
- [x] ✅ Export TXT un JSON saglabā failu, un to var atvērt.

P.S. Skan lapā nezinu vai vajag, bet lai ir iespēja atspējot lai nerāda slēptos failus un mapes (pēc noklusējuma lai tie ir iespējoti) un to vajag kaut kā atzīmēt, ka tie ir slēptie
- 🔧 Scan rezultātu joslā ir izvēles rūtiņa **"Slēptās (n)"**, pēc noklusējuma ieslēgta, un izvēle tiek saglabāta. Slēptajām mapēm un failiem pie nosaukuma ir atzīme *slēpta*. Vajag jaunu skenēšanu.

## 2. Scan
- [ ] 🟡 Mērķu saraksts: izvēle saglabājas pēc lietotnes pārstartēšanas.
- [x] ✅ Start, Pause/Resume un Cancel strādā. Progresa logu var aizvērt un atvērt vēlreiz ar "Show progress".
	-	 Kad iepauzē skanēšanu, folders rindas dati raustās, strādā kā pauze, tā atsākšana, loga aizvēršana, atvēršana un skanēšana notiek arī fonā
	- 🔧 Iemesls: pauzes laikā katrs skenēšanas pavediens ~12 reizes sekundē sūtīja progresu, un viss saraksts pārzīmējās. Tagad pauzes laikā tiek sūtīts tikai retāks signāls. Vajag pārbaudīt vēlreiz.
- [x] ✅ Ja skenēts tikai viens disks, ir **viena** cilne.
- [ ] 🟡 Ja skenēti vairāki mērķi, ir cilne "All" un cilne katram mērķim.
	- Mums otrajā skanēšanā arī iet cauri tam pašam diskam kas tika skanēts tikko, vajag uzlikt vai kādu laiku kad netiek skanēts atkal, kaut vai 5 minūtes, nezinu, varbūt arī nevajag, pēc skanēšanas jāuzgaida un parādas arī izvēles all drives, c disks un d disks
	- 💬 Skenēšana vienmēr iet cauri tam, kas ir atzīmēts. Ja atzīmēti C un D, tiek skenēti abi. Kešatmiņa jau tagad izlaiž lielās aizsargātās mapes, kas ir lielākā daļa no laika. "Neskenēt vēlreiz 5 minūtes" es neieviesu: tad jaunas izmaiņas (izdzēsts, pārvietots) nebūtu redzamas, un Tev pašam būtu jāatceras, kāpēc. Ja gribi, varu pielikt pogu "Skenēt tikai jaunos mērķus".
- [x] ✅ Otrā skenēšana ir ātrāka (kešatmiņa aizsargātajām mapēm).
- [ ] 🔧 Pēc otrās skenēšanas jaunās mapes ir iezīmētas.
	- Es gan neredzu kur rakstīts reskan
	- 🔧 Jaunajām mapēm pie nosaukuma ir atzīme **NEW**, un joslā ir poga **"Tikai jaunās (n)"**. Tā parādās tikai tad, ja jaunas mapes ir. Pirmā skenēšana katram diskam ir tikai sākumpunkts, tāpēc NEW parādās tikai no otrās skenēšanas.
- [x] ✅ Group by Owner:
  - [x] sistēmas mapes ir grupā "Windows";
  - [x] Java, Eclipse Adoptium, Office vfs un Windows Kits zem sava īpašnieka;
  - [ ] 🔧 Desktop un Temp nav "portable".
	-	 Neatradu dekstop, iespējams uz joslas Scan results nepieciešams iecentrēt meklētāju kas reāllaikā meklē un ir x lai nodzēstu ierakstīto
	- 🔧 Scan results joslas vidū ir **meklētājs**: meklē reāllaikā pēc nosaukuma, ceļa un īpašnieka, un tam ir ✕ poga (arī Esc notīra). Darbojas abos skatos.
- [x] ✅ Konteksta izvēlne: Copy, Open folder, Details, Ignore/Unignore, Assign owner, Search web, Suggest to community.
	- Šie visi konteksta izvēlnes darbojas, atverot Browse contetn uz mapes dubulklikšķis iekrāso nosaukumu, jālabo, pie failiem nepieciešams kaut vai ielikt tukšu bultiņu labajā pusē, lai saturs neizdībās, lai ir vienā rindā, tā būs smukāk
	- 🔧 Browse content: dubultklikšķis vairs neiezīmē tekstu, un failu rindām ir neredzama vieta bultiņas vietā, tāpēc visas rindas ir vienā līnijā.

## 3. Apps & Games
- [x] ✅ Filtri cilnē Installed: "Programs" un "Registry only" darbojas atsevišķi un kopā.
- [ ] 🟡 Izvēle saglabājas pēc pārstartēšanas.

P.S. Mums te noteikti nepieciešams ielikt uz reģistra atvērt reģistru un kopēt reģistra rindu, atinstalējot ir iespējams nepieciešams lai neprasa palaist ps un noņemot reģistru arī, lai tas notiek automātiski un programmai vajag dot iespēju pārstartēt DFM ar administrātora tiesībām lai var izpildīt visu automātiski, to pogu varam ielikt uz nosaukuma joslas augšā
- 🔧 Konteksta izvēlnē ir **"Atvērt reģistra redaktorā"**: regedit atveras tieši uz šīs atslēgas, bet Windows pats prasīs UAC. Ir arī **"Kopēt reģistra atslēgu"** pilnā formā `HKEY_LOCAL_MACHINE\…`, ko var ielīmēt regedit adreses joslā.
- 🔧 Nosaukuma joslā augšā ir poga **"Palaist kā admin"** (vairogs). Tā pārstartē DFM ar administratora tiesībām, un tad atinstalēšana un reģistra/mapju tīrīšana notiek bez UAC un PS logiem. Kad tiesības ir, poga kļūst par oranžu atzīmi "Administrators".
	- ⚠️ Izstrādes režīmā (`npx tauri dev`) poga paziņos, ka nav pieejama, jo, aizverot izstrādes procesu, tiek apturēts arī dev serveris. Pārbaudi to instalētajā versijā (`npx tauri build`).
- [x] ✅ Ollama, Prometheus un Devin‑Next ir Installed, nevis Portable.
- [ ] 🟡 Cilnes: Windows Apps, Games, Portable games, Portable, Leftovers, Registry leftovers.

P.S. Mums drusku gļuko kollonu pārvietošanu un platuma mainīšanu
- 💬 Lūdzu apraksti precīzāk vai atsūti video: kurā tabulā, ko darīji (velc kolonnas virsrakstu / maini platumu) un kas notika (lec atpakaļ, nepareiza vieta, platums atiestatās). Žurnālā kolonnu darbības netiek rakstītas, tāpēc šeit tavs apraksts ir vajadzīgs.
- [x] ✅ Spēle un programma ir atšķirtas pareizi.
	- 💬 Kā to nosaka: spēle ir tā, kas instalēta caur spēļu palaidēju (Steam, Epic, GOG, EA, Ubisoft, Battle.net, Xbox), vai kurai izdevējs ir spēļu studija, vai kuras mapē ir spēļu dzinēja faili (Unity, Unreal, Ren'Py u.c.). Pārējais ir programma. Tāpat to dara arī citas programmas, piemēram, Playnite un GOG Galaxy.
- [x] ✅ Tikai-reģistra rindas ir citā krāsā un redzamas arī ar peli uz rindas.
- [x] ✅ Online lookup ir ieslēgts iestatījumos un strādā fonā.
- [x] ✅ Konteksta izvēlne: Open install folder, Uninstall, Details.
	- 🔧 **Search web** tagad ir arī Apps & Games izvēlnē.

## 4. Uninstall ⚠️
- [x] ✅ Saraksts rāda patieso izmēru.
	- Ir ieraksti kuriem diemžēl nav instalācijas ceļa, izmēra un instalācijas datuma
	- 💬 Tas ir normāli: šos datus programma pati ieraksta reģistrā instalējot, un daudzi instalētāji tos neieraksta. Ja nav ceļa, nav arī ko izmērīt.
- [x] ✅ ⚠️ Atinstalēšana ar "Silent": visu izdara pati, jāapstiprina tikai UAC.
	- 🔧 Ar pogu "Palaist kā admin" arī šis UAC vairs netiks prasīts.
- [x] ✅ ⚠️ Atinstalēšana bez "Silent" atver parasto atinstalētāju.
- [x] ✅ ⚠️ Atlikumu dialogs: reģistra ieraksti tiek izdzēsti, un ar UAC parādās "Done with administrator rights".
- [ ] 🟡 ⚠️ Atzīmētās mapes nonāk atkritnē. Pārbaudi uz programmas, kurai ir dati AppData.
- [ ] 🟡 ⚠️ "Keep folder" atstāj mapi un ieliek tajā `info.txt`.
- [ ] 🟡 ⚠️ Ja UAC atteiksi, nekas netiek salauzts.

## 5. AppData
- [x] ✅ Viss punkts darbojas: cilnes, atlikumu krāsas, droša dzēšana, pārvietošana un atgriešana, atteikumi.

## 6. Unknown Folders
- [x] ✅ Assign owner, Ignore un Suggest to community darbojas.
	- Šeit ir arī mapes, kas ir no maniem datiem, piemēram video, te iespējams nepieciešams pielikt papildus mapes kas ir lietotāja dati lai var atzīmēt un šie dati parādas tikai tajās cilnē, kā piemēram fotogrādikas, video un tādas lietas, kas neatttiecas uz programmām un spēlēm, visam jādarbojas, atzīmēšana darbojas, bet ir tā, ka mums šeit rādās ne tikai pašas programmas vai spēles, bet arī app datu piemēram spēles seivi, bet atzīmēt var, kā arī Found online rāda mapi New folder kas ir iekš multfilmu mapes citā diskā, joicīgi ko atrada internetā
	- 🔧 Jauna cilne **"Personīgie dati"**:
		- tajā automātiski nonāk Videos, Pictures, Music, Downloads, Desktop un OneDrive mapes;
		- pārējās mapes var pievienot ar labo klikšķi → "Atzīmēt kā personīgos datus" (un noņemt ar "Nav personīgie dati");
		- šīs mapes vairs nav Unknown cilnē un netiek piedāvātas tīrīšanai.
	- 🔧 Spēļu saglabājumi vairs nav Unknown cilnē, tikai "Possible game data" cilnē.
	- 🔧 Vispārīgi nosaukumi ("New folder", "Jauna mape", "Backup", "Old", "2024"…) vairs netiek meklēti internetā, un vecie dīvainie atradumi pazūd.

## 7. Large Files
- [x] ✅ Minimālais izmērs, Open folder un Copy path.
	- Te gan visam pa lielam ir brīdinājums, izņemot NVIDIA mapei ar šeideru kešu laikam, brīdinājumi ir pat multifilmu mkv video failiem
	- 🔧 Tavi faili (video, audio, foto, dokumenti, arhīvi) ārpus Windows, programmu, AppData un spēļu mapēm tagad ir zilā krāsā ar atzīmi **PERSONĪGS**, nevis dzeltenā krāsā. Uzbraucot ar peli, redzams paskaidrojums. Grupēšana pa veidiem jau ir cilnēs augšā: Video, Archive, Disk image, Installer, Game, VM.

## 8. DirTree
- [ ] 🔧 Treemap kā WizTree.
	- Vis sir labāk nekā bija, dubultklikšķis uz bloka, bloks atveras norādit mapi, bet tad vairs iekš blokus nerāda un mums vajagdzētu šos blokus iedalīt kā ir, piemēram bloks users kuram ir bloka augsā nosaukums un tad iekšā ir vēl bloki iedalīti, tad vēl iedalīti lai redz detalizētāk, vismaz kādas 5-6 reizes mapi mapē un tā, lai rāda līdzīgāk kā WizTree koku, tur ir lieliski viss attēlots
	- 🔧 Bloki tagad ir **ligzdoti kā WizTree**:
		- katrai pietiekami lielai mapei augšā ir virsraksta josla ar nosaukumu un izmēru, un tās saturs ir iekšā;
		- līmeņu ir līdz 10, cik ļauj vieta;
		- mape un viss tās saturs ir vienā krāsu tonī, un dziļāki līmeņi ir tumšāki.
	- 🔧 Dubultklikšķis vairs neieiet divus līmeņus dziļāk. Agrāk otrais klikšķis trāpīja jau jaunajā skatā, un tāpēc bloki "pazuda".
	- 🔧 Ja mapes saturs pirmajā mērījumā netika iekļauts (mērījumam ir 8000 mezglu limits), atverot šo mapi, tā tiek izmērīta atsevišķi, un bloki parādās.

## 9. Safe Cleanup ⚠️
- [x] ✅ Cilnes, Ignore/Unignore, Clean, Clean all.
	-	 Te mums ir tikai daži ieraksti un visi ar GREEN, augšā ir Clean ann un kopējo izmēru rāda 11.776MB, bet tas izmērs ir keirni lielāks, te ir problēmiņa, turklāt es notīrīju Temp mapi, bet tā joprojām rādās, viss pārējais izskatās ok
	- 🔧 Pogas teksts bija "Clean all (11 · 776 MB)", kas izskatījās kā "11.776 MB". Tagad tas ir **"Iztīrīt visu: 11 mapes · 776 MB"**.
	- 🔧 Apstiprinājuma logā izmērs un ceļš vairs nav salipuši kopā.
	- 🔧 Pēc tīrīšanas sarakstā uzreiz redzams, cik **palika** katrā mapē. Temp mapē parasti paliek faili, kurus pašlaik izmanto atvērtas programmas, un tos Windows neļauj izdzēst. Pati mape paliek sarakstā, jo tā vienmēr būs.
	- 💬 Te ir tikai GREEN mapes, jo Safe Cleanup ir tikai droši tīrāmais (kešs, temp, avāriju atskaites). YELLOW mapes ir jāizvērtē pašam AppData un Unknown lapās.

## 10. Settings
- [x] ✅ Viss izskatās labi, un šaurā logā viss smuki sabīdās.
- [ ] 🔧 Online lookup: jauna izvēle **"Manuālo meklēšanu internetā atvērt logā lietotnes iekšienē"** (pēc noklusējuma ieslēgta). Skat. 11. punktu.
- [ ] 🟡 Relink after reinstall: pārbaudīsim pēc Windows pārinstalēšanas.

## 11. Vispārīgi
- [x] ✅ Darbojas ātri, un ielādes ir normālas.
- [ ] 🔧 **Meklēšana internetā lietotnes iekšienē:**
	- "Search web" atver nelielu logu pašā DFM: tikai rezultātu lapa, bez adreses joslas, un pēc pārstartēšanas tā vairs nav;
	- lietotnes izmērs nepalielinās, jo tiek izmantots tas pats WebView2, kas jau ir Windows;
	- šim logam nav pieejas DFM funkcijām, tāpēc lapa nevar neko darīt ar taviem failiem;
	- ja labāk gribi parasto pārlūku, iestatījumos to var izslēgt.
- [ ] 🟡 Instalētājs (`npx tauri build`): instalē, palaižas un atinstalējas tīri. Tur arī pārbaudi "Palaist kā admin".
