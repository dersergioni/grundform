# <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg"><img src="docs/images/logo.svg" width="40" height="40" alt="" align="top"></picture> grundform

grundform is an Obsidian plugin for learning languages, one or several at a time. You look up a word in your language or in a language you learn, and the card shows each of its senses side by side in all of them: the dictionary entry, the transcription, the key forms, a short definition and an example. A sense can be saved as a row of your dictionary note, and the study tab goes through the rows of the note with spaced repetition.

![The card of German "Bank" in English, German and French: two senses, each with entries, transcriptions, definitions and an example, and the rows of the dictionary note that hold them](docs/images/card.png)

The plugin is made and used in Obsidian on macOS and iOS. It uses only what Obsidian offers on every platform, so it should run on Windows, Linux and Android as well, but it has not been tried there. On Android the card has no speaker buttons: Obsidian there has no speech synthesis. The plugin asks an AI model through an OpenAI-compatible API with your own key and checks German and French words against Wiktionary.

The cards are written by the model, which can get a sense, an equivalent or a form wrong, so look a card over before you save it; Wiktionary confirms only the transcriptions and noun genders of German and French words and the plurals of German nouns. A new card takes about 17 seconds and costs about $0.006 with the default model; a card looked up before opens at once from the cache and costs nothing.

## Contents

- [Features](#features)
- [Installation](#installation)
- [Settings](#settings)
- [Usage](#usage)
- [The card](#the-card)
- [Dictionary](#dictionary)
- [Study](#study)
- [Requests, cost and cache](#requests-cost-and-cache)
- [Development](#development)
- [License](#license)

## Features

- Every sense of a word side by side in two or more of fourteen languages, in the order you choose: English, French, German, Russian, Spanish, Italian, Portuguese, Dutch, Swedish, Polish, Czech, Ukrainian, Greek and Turkish.
- Lookup from an input field, from the selection in a note, from the editor context menu and from an `obsidian://` link; with a shortcut, from any app on the iPhone and on the Mac.
- German and French transcriptions, noun genders and German plurals checked against Wiktionary.
- Saving a sense as a row of a dictionary note, and marks for the words and senses the note already holds.
- A study tab: each row of the dictionary note as two cards, one in each direction, with spaced repetition and how well each card is learned, the rows to browse one by one or as a list, and flags for the rows to look at again.
- A cache of earlier cards on each device.
- Any OpenAI-compatible provider and model with structured outputs, that is, a strict JSON schema for the answer.

## Installation

You need:

- Obsidian 1.7.2 or later;
- an API key of OpenAI, from [platform.openai.com/api-keys](https://platform.openai.com/api-keys), or of another OpenAI-compatible provider whose models answer with a strict JSON schema. With a provider that does not keep to the schema, lookups fail with "does not follow the schema". The provider bills each request: with the default model a card costs about $0.006; see [Requests and cost](#requests-and-cost). The OpenAI API is billed apart from a ChatGPT subscription and needs credit on the account; without it every lookup fails with HTTP 429.

grundform is not in the community plugin catalog yet. Install it in one of two ways:

- **From the release:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/dersergioni/grundform/releases/latest) into the folder `.obsidian/plugins/grundform/` of your vault, which you create. Then open Settings → Community plugins in Obsidian, turn community plugins on if they are off, reload the list of installed plugins and enable grundform.
- **With BRAT:** install the community plugin [BRAT](https://github.com/TfTHacker/obsidian42-brat) and run its command "Add a beta plugin for testing". Enter `dersergioni/grundform`, choose Latest version, leave "Enable after installing the plugin" checked and press Add plugin; without a version chosen the button does nothing. BRAT installs the latest release and, when Obsidian starts, updates the plugin to each new one.

To build the plugin from source instead, see [Development](#development).

To start, click the ribbon button "Look up a word in grundform" and type a word: the first lookup asks for your language, the languages you learn and the key. The card then offers to choose or create a dictionary note to save senses to, and the ribbon button "Study the grundform dictionary" opens the study tab.

On a phone or tablet the plugin arrives with the vault when the vault syncs, for example through iCloud or Obsidian Sync. Enable it there under Settings → Community plugins as well. Obsidian Sync carries plugins only with Active community plugin list and Installed community plugin list turned on under Settings → Sync on each device; both are off by default. Whether it also carries the study files in the plugin folder has not been tried.

To update without BRAT, replace the three files with those of the new release. Obsidian loads the code of a plugin when it starts or when the plugin is turned on, so after an update restart Obsidian or turn grundform off and on, on every device once the vault has synced.

Uninstalling grundform in Obsidian deletes its folder, `.obsidian/plugins/grundform/`, with the settings, the key and the answers of the study tab; copy the `study` folder first to keep the progress. The cache of cards and the example sentences stay in the storage of Obsidian on each device. Clear cache in the settings empties the cards, not the examples.

## Settings

The first lookup asks for your language, the languages you learn and an OpenAI key, and then shows the card. Your language, preselected from the language of the Obsidian interface when grundform knows it, becomes the setting Your language and the first card language, and the languages you learn follow it. For another provider, and to change anything later, open Settings → grundform. With a key entered there first, the first lookup asks only for the languages, and not at all if you have also chosen Your language or changed the card languages there.

| Setting          | Default                     | Meaning                                                                                                                                |
| ---------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| API base URL     | `https://api.openai.com/v1` | An OpenAI-compatible API with structured outputs, for example `https://api.x.ai/v1` for xAI.                                           |
| API key          | empty                       | The key of that provider.                                                                                                              |
| Model            | `gpt-6.1-terra`             | The model name at that provider.                                                                                                       |
| Reasoning effort | `none`                      | Sent as `reasoning_effort`; "provider default" leaves the parameter out for models that do not accept it.                              |
| Dictionary note  | empty                       | The note that Save appends rows to; see [Dictionary](#dictionary).                                                                     |
| Card languages   | French, German, English     | The columns of the card in order. Add, remove and reorder languages; a card needs at least two.                                        |
| French nouns     | l'hôtel [m]                 | How a French noun before a vowel shows its gender; see [Entry conventions](#entry-conventions).                                        |
| English          | British                     | British or American words, spellings, transcriptions and voice; see [Entry conventions](#entry-conventions).                           |
| Explanations     | your language               | The language of the notes, of the grammatical form of a query and of the glosses: your language or English; see [The card](#the-card). |
| Your language    | first card language         | Your own language, one of the card languages, and the language of the forward card; see [Study](#study).                               |
| New cards a day  | 10                          | The new cards a day, forward and reverse together; see [Study](#study).                                                                |

The first lookup sets the API key, the card languages and Your language, so for these three the defaults hold only until then.

The settings, the API key included, are stored in `.obsidian/plugins/grundform/data.json` in the vault and sync with it. Before each save, and when Obsidian comes back to the foreground, grundform takes the settings that another device changed meanwhile, except the ones changed on this device. In a vault kept in git, add `.obsidian/plugins/grundform/` to `.gitignore` before you enter the key.

## Usage

### Look up a word

Click the ribbon button "Look up a word in grundform" or run the command "grundform: Look up a word". Type a word or a short phrase in any card language and press Enter. An inflected form works too: _legte ab_ opens the card of _ablegen_.

While the model writes a new card, the window counts the seconds. A query can be at most 80 characters long; a longer one shows a notice.

### Look up the selection

Select a word in a note and run the command "grundform: Look up the selection". It works in editing and in reading mode. Give the command a hotkey under Settings → Hotkeys: a hotkey keeps the selection in place.

### Context menu

In editing mode, right-click the selection or a word and choose "Look up "…" in grundform". Without a selection the item takes the word at the cursor. Reading mode has no text context menu for plugins; use the command with a hotkey there.

### Link

`obsidian://grundform?word=ablegen` opens the card of a word from any app, note or script. The optional parameter `lang` names the language of a word that exists in several languages, as in `obsidian://grundform?word=bald&lang=de`. Encode spaces and non-ASCII letters, as in `word=legte%20ab`.

### Share Sheet on the iPhone

A shortcut turns the link into an item of the Share Sheet: select a word in Safari, Books or any other app, tap Share and choose grundform. To create the shortcut in the Shortcuts app:

1. Tap + to create a shortcut.
2. Open its details and turn on Show in Share Sheet. An input action appears at the start of the shortcut.
3. In the input action, turn off every content type except Text. Tap Continue in the input action and choose Ask For, so that the shortcut asks for a word when you run it directly.
4. Add the action URL Encode and give it the Shortcut Input.
5. Add the action Text with `obsidian://grundform?word=` followed by the variable URL Encoded Text.
6. Add the action Open URLs and give it the Text.
7. Name the shortcut grundform.

Some apps share a quote with the book title or a link instead of the bare selection. Such text can exceed 80 characters, and the card does not open.

### Services menu on the Mac

When the Shortcuts app syncs through iCloud, the shortcut appears on the Mac as well. In the Shortcuts app on the Mac, open its details, turn on Use as Quick Action and select Services Menu. Then select a word in any app and choose grundform under Services in the app menu or in the context menu.

## The card

- **Head:** the dictionary form of the word and its language. When the query is an inflected form, the head adds the query and its grammatical form, such as _legte ab: preterite, 1st and 3rd person singular_ for _ablegen_. A line under it lists the same spelling in another card language with a gloss, such as English _bald_, hairless, for German _bald_. When the model took the word for a word of the wrong language, tap the flag of the head and pick the right one: the card is looked up again with that language as the hint.
- **Columns:** one per card language, marked with a flag.
- **Rows:** one per sense, most frequent first, at most six. The narrow left column holds the number and the part of speech of the sense and, once a dictionary note is chosen, the Save button or the number of the row that holds the sense.
- **Cells:** the entry, such as a noun with its article and plural; on one line under it, a speaker button, the transcription and the key forms, such as _legt ab, legte ab, hat abgelegt_; up to two alternatives; a short definition in the language of the column.
- **Examples:** one sentence per sense, each translation under its language.
- **Notes:** up to two hints against typical mistakes, such as false friends or a construction that differs between the languages, and a line such as "Gender: fr f, de m" when the genders differ, as for _la lune_ and _der Mond_. A noun of both genders, such as French _l'élève_, agrees with either.
- **Footer:** the model, the time of the lookup or "from cache", and the result of the Wiktionary check.
- **Unknown words:** spelling suggestions instead of a card.

The notes, the grammatical form of the query and the glosses are written in your language, such as _претерит, 1-е и 3-е лицо единственного числа_ for _legte ab_ with Russian, or in English, as the setting Explanations chooses. With English as your language the setting does not show. The labels of the card, such as the parts of speech and the gender line, stay in English.

The speaker button reads the entry aloud with a voice of the system, without the network and at no cost: each form and variant in turn, without the hints in brackets and parentheses, and a French noun with its article elided where French elides it, _l'accord_ for _le accord_. Every card language but your language has the button, and so do the words in the study tab. English is read with a British or American voice, as the setting English chooses. Better voices can be downloaded: on the iPhone in Settings → Accessibility → Spoken Content → Voices, on the Mac in System Settings → Accessibility → Spoken Content → System voice → Manage Voices. On the iPhone, silent mode may mute the voice. Obsidian on Android has no speech synthesis, so there the button does not show.

On a narrow screen, such as a phone, each sense is a block: its number and part of speech with the Save button on one line, then the languages one under another, each with its flag on the left and the entry next to it, then the examples as an indented block in the same order, then the notes.

<img src="docs/images/card-mobile.png" width="300" alt="The same card in the phone layout of Obsidian: each sense as a block with the languages one under another">

### Entry conventions

Russian, French, German, English, Spanish and Italian follow detailed learner's-dictionary conventions, with two choices in the settings:

- French nouns with their gender. Before a vowel or a mute h, the setting French nouns chooses between the elided article with the gender in brackets, such as _l'hôtel [m]_, and the full article, such as _le hôtel_; other nouns have their article, such as _la maison_, or _le haricot_ before an aspirated h. Only an irregular plural is given, such as _l'œil [m], les yeux_; grundform drops a regular plural that the model adds, such as _les ascenseurs_. A noun used only in the plural has its gender in brackets, such as _les vacances [f]_;
- French adjectives with both forms, such as _petit/petite_;
- German nouns with the article and the plural, such as _der Apfel, die Äpfel_;
- Spanish nouns with the article, such as _el libro_, and the gender in brackets where the article hides it, such as _el agua [f]_; Italian nouns with the article and, before a vowel, the elided article with the gender in brackets, such as _l'albero [m]_; in both, a noun of both genders with both articles, such as _el/la estudiante_ and _l'artista [m/f]_, and only an irregular plural, such as _l'uomo [m], gli uomini_;
- Spanish and Italian adjectives with both forms, such as _rápido/rápida_; Spanish verbs with an irregular or a changing stem with three forms, such as _tengo, tuve, tenido_, and Italian verbs with the present and the passato prossimo with its auxiliary, such as _vado, sono andato_;
- Spanish transcriptions of the Spanish of Spain, such as [ˈθjelo], and Italian ones with open and closed vowels and double consonants, such as [ˈt͡ʃɛlo] and [ˈbratt͡ʃo];
- French, German, Spanish and Italian articles, possessives and demonstratives with each form on a line of its own, such as _mon_, _ma_, _mes_ and _mein_, _meine_;
- English words, spellings, transcriptions and voice of the variant that the setting English chooses: British, such as _lift_, _colour_ and [ˈwɔːtə], or American, such as _elevator_, _color_ and [ˈwɑːtɚ]; verbs with _to_;
- Russian nouns in the nominative and verbs in the aspect of the sense, and `(о женщине)` after a masculine noun where Russian has no feminine noun for a woman. Russian as the language you study from has no transcription and no forms. Russian as a language you learn, with another language as yours, has a transcription with the stress and the reduced vowels, such as [məɫɐˈko] for _молоко_, the present forms and the other aspect of a verb, such as _пишу́, пи́шешь; pf. написа́ть_, and the forms of a noun whose stem or stress changes, such as _отца́, отцы́_.

Portuguese, Dutch, Swedish, Polish, Czech, Ukrainian, Greek and Turkish follow general learner's-dictionary conventions: a noun with its article where the language has one, a verb in the infinitive or, as in Greek, in the form its dictionaries give, and a transcription with the stress. Portuguese is the Portuguese of Portugal, such as _o comboio_ [kõˈbɔju] for a train, with its flag and voice.

Both choices apply to the card and to the rows that Save adds; rows already in the dictionary note stay as they are, and the marks on the card find a row in either form of a French noun. Changing English looks words up anew, and so does a change of Your language that makes Russian your language or a language you learn; a cached card serves both forms of French nouns.

### Wiktionary check

The model gets a few percent of the transcriptions wrong, so grundform checks the German and French words of each card against [de.wiktionary.org](https://de.wiktionary.org) and [fr.wiktionary.org](https://fr.wiktionary.org):

- **Transcriptions:** the model's transcription stays when Wiktionary lists it among the accepted ones, such as [ɑ̃ləve] next to [ɑ̃lve] for _enlever_; otherwise Wiktionary's preferred transcription replaces it, such as [tɛʁˈmiːn] for _Termin_. French transcriptions keep the conventions of the dictionary: [a] where Wiktionary writes [ɑ], as in [klase] for _classer_, and liaison marked with ‿, as in [lez‿amaʁ].
- **German nouns:** a wrong article, gender or plural is replaced, such as _die Leiter, die Leitern_ for the ladder. Any plural that Wiktionary lists stays, such as _die Pizzen_ next to _die Pizzas_. A noun the model marks with [sg] keeps the mark, because one sense can lack the plural that another sense has, as _das Wetter_ does.
- **French nouns:** an article or gender that contradicts Wiktionary is replaced, such as feminine _l'échelle [f]_ for masculine _l'échelle [m]_, or _la échelle_ for _le échelle_ with the full article.

A question mark after a transcription means that Wiktionary did not confirm it, and the transcription stays as the model gave it. This happens when:

- Wiktionary has no entry for the word, as for most phrases;
- Wiktionary pronounces homographs differently, such as French _chat_, [ʃa] for a cat and [tʃat] for an online chat;
- the check failed.

Words of the other languages are not checked and have no question mark. German and French cells with several forms, such as _mon_, _ma_, _mes_, are not checked either and keep the question mark. A French adjective with its feminine form, such as [pəti/pətit], keeps it too, since Wiktionary gives only the masculine form: the masculine part is checked like any transcription, and the feminine part stays as the model gave it.

The footer says "checked against Wiktionary", or "Wiktionary unavailable" when the check failed, for example without a network connection or after too many lookups in a short time. A card without German or French words shows neither.

The requests name grundform and its repository in the Api-User-Agent header, as Wikimedia asks of API clients. A lookup makes up to two requests, one to each Wiktionary.

## Dictionary

### Format

The dictionary is a Markdown table in a note. The first column is the number, named `No.`, `Nr.` or `#`; the other columns are named after languages in English:

| No. | Russian translation | French | French transcription | German | German transcription | English translation | English transcription |
| --- | ------------------- | ------ | -------------------- | ------ | -------------------- | ------------------- | --------------------- |

- A column named after a language, alone or with `translation`, holds its entries, and a column with `transcription` holds its transcriptions. Other columns are kept.
- grundform uses the first such table of the note; tables in code blocks and comments do not count. Text outside the table, such as a legend, stays as it is.
- Keep a blank line after the table. Markdown reads a line of text right after it as one more row, and Save stops with a message.
- Keep comments and code blocks out of the table. A comment line between rows ends the table for grundform, so Save stops with a message while rows follow it.

### Choosing the note

No note is chosen at first, and the card shows no dictionary marks. Settings → grundform → Dictionary offers two buttons, and until a note is chosen, the head of the card and the study tab offer them as well:

- **Choose…** picks an existing note. The card languages become the languages of its columns, in their order; a note with fewer than two language columns leaves the card languages as they are.
- **Create…** creates a note with an empty table for the current card languages: a column for each language and one for its transcription, except for Russian when you study from it. Its window asks for a folder and a note name; typing in the folder field lists the vault's folders, and an empty folder means the vault root. The line under the fields shows the path of the new note.

A note chosen or created from a card opens the card again with its Save buttons, from the cache unless the note changed the card languages.

The line under the buttons shows the rows and languages of the note and the card languages it has no column for, or what keeps grundform from using the note. Renaming or moving the note in Obsidian keeps it the dictionary.

### Marks on the card

- **"In the dictionary: 532, 1624"** under the head lists the rows that hold the word. When the note has no column for the language of the word, the line says so instead.
- **"Row 532"** in a sense means that a row holds this sense: it agrees with the sense in every language where both have an entry, and there are at least two such languages. A language agrees when the entry of the row is the entry of the card or one of its alternatives. German entries are compared with their letter case, which tells _das Essen_ from _essen_.
- **"Similar: row 1624"** next to the Save button means that a row agrees with the sense in two languages and differs in another, often by a synonym, such as French _classer_ where the row has _ficher_. A dictionary may keep such a synonym in a row of its own, so Save stays available.

### Saving a sense

Save adds the row at once: the entry and transcription fields are filled from the card, and the fields of other columns stay empty. Hold Save, or right-click it on a computer, to see the row first, one field per column, correct any field and then press Save. The row gets the next number and goes to the end of the table. Definitions, forms, alternatives, examples and notes stay in the card. After a save the card reads the note again, so the marks of all its senses follow the rows the note holds now.

Save never adds or removes columns: a card language without a column is left out, and a language removed from the card keeps its column in the note. grundform aligns the whole table the way Prettier does, so a later Prettier run leaves the note unchanged. On a table that is not aligned yet, the first Save aligns every row.

## Study

The study tab shows the rows of the dictionary note as cards. Open it with the ribbon button "Study the grundform dictionary" or the command "grundform: Study the dictionary". Until a dictionary note is chosen, the tab offers to choose or create one; see [Choosing the note](#choosing-the-note).

### Cards

Each row gives two cards for your language, the setting Your language, by default the first card language:

- **Forward card,** marked "From English" for English: shows the word in your language and asks for the words of the other languages.
- **Reverse card,** marked "To English": shows the word in another language of the row and asks for the rest of the row. Each study day with an answer to the reverse card takes the next language of the row, and neighbouring rows start from different languages. A word that another row holds as well, such as German _bitte_ in the rows for _please_ and for _you're welcome_, does not tell which row the card asks for, so the card shows the other languages instead; it shows such a word only when every other word of the row is in another row too.

The forward card always shows your language, so give each row a word of its own there: two rows with the same English word, such as _bank_ for _die Bank_ and for _das Ufer_, ask the same question with different answers. A hint in parentheses tells them apart, as in _bank (river)_.

A row gives cards when it has a number, a word in your language and a word in at least one other language. A language without a word in the row is left out of its cards. Of rows with the same number, the first one that can give cards does. Your language without a column in the note gives way to the first language column.

### Learn

![The study tab in Learn: a new forward card of "train" with the answer shown, an example sentence under the French word and the four rating buttons](docs/images/study.png)

On a phone or tablet, Show answer and the rating buttons stay at the bottom edge of the tab, under the thumb, and are large for quick taps. Show answer takes the room under the card, and the four ratings share the same room as a square of two by two. With a phone turned sideways they stand to the right of the card as ordinary buttons, and so does the pad of Browse.

The line over the card shows the row number, the direction, and new for a card not answered yet or how well the card is learned, as a percent. The percent follows how long the word holds in memory, that is, the time after which you recall it with a chance of 90%, on a scale where a year is 100% and each doubling of the time adds about as much: a day is 12%, a week 35%, a month 58%, three months 76%. A first answer gives 3% to 38%, and Again lowers the percent. At 100% the card still comes back, about once a year or later; only Known takes a row out of study. The flag at the end of the line flags the row, as [Flagged](#flagged) describes.

The card lists the languages of the row one under another, in the order of the columns. The word it asks about stands in bold in its own line, with its transcription; the other lines are empty and one line high. Showing the answer fills them in and sets the word asked about a little lighter; only a word of several lines, such as French _mon, ma, mes_, makes its line taller.

A speaker button after a word reads it aloud, as on the card. The button with lines after a word shows an example under it: a short everyday sentence with the word in this sense, the same sentence in every language of the row, so each line shows its own translation; the button hides it again. The first example of a row asks the model for the sentences of all its languages, one request of a few seconds, and the device keeps them, so the other lines and later visits show them at once. Before the answer is shown, only the word asked about has the buttons.

Recall the answer, press Show answer or Space, and rate how well you remembered it with Again, Hard, Good or Easy, or with the keys 1 to 4; Space rates Good. A click or tap on a rating in the first 0.4 seconds after the answer is shown is ignored, so that a double tap on Show answer gives no rating. Each button shows when the card is due again. The answer lists every word of the row with its transcription, and clicking or tapping a word looks up its dictionary form in the language of its column.

- **Schedule:** FSRS, a spaced-repetition algorithm that Anki also offers, aiming at 90% recall. A new card rated Again, Hard or Good and a forgotten card come back within minutes, up to 20 minutes early when no other card is left, and a new card rated Easy comes back in days. Once you have answered a new card of the day, the cards that come back within minutes wait until the new cards of the day are done, so the new words follow one another, also after a break.
- **Cards of a day:** the cards due that day, and up to New cards a day new cards: forward cards of new rows in the order of their numbers, and the first reverse cards of rows whose forward card was first answered on an earlier day. The two kinds share the limit and are taken in turn, so a day with reverse cards waiting brings new words as well; a limit of 50 with 21 reverse cards waiting gives 21 of them and 29 new words. New cards a day set to 0 stops new cards.
- **One card of a row a day:** the second card of a row waits for the next day, so one card does not give away the answer of the other. While one card of a row is in its learning steps, the other waits as well.
- **Day:** a study day starts at 4:00, so a session after midnight counts for the evening before.

The line at the top shows the cards to repeat, which are the cards seen before that are due today, the new cards still to come today, up to New cards a day for both directions together, the answers of the day and the days in a row with answers; the last two count the answers from every language set as yours. Undo, or Cmd+Z (Ctrl+Z on Windows and Linux), takes back the answers given in the tab since it opened for the current dictionary note and your language, latest first, and shows the card again. Under a shown answer, Open the row in the note opens the dictionary note at the row, for example to correct a word; in editing mode on a computer the cursor goes into its first cell.

### Browse

Browse shows one row at a time in the order of the table, with all its words and transcriptions, each a link to its card, and the speaker and example buttons. Under a row that gives cards, the state of its two cards: new, known, or how well the card is learned, as in Learn, how long it holds in memory and when it comes back, such as "58%, holds 1 month, due in 3 days", with "learning" for a card in its learning steps. The flag over the row and Open the row in the note work as in Learn. The line at the top counts the rows that give cards as words: in review, with both cards answered and out of their learning steps, learning, not started, and known; a forgotten card takes its word back to learning. Browse opens at the row shown last on any device, as [Progress](#progress) describes.

The pad under the row holds the controls:

- **‹ and ›,** or the arrow keys, move to the previous or next row. The number field jumps to a row; a number that no row has goes to the next row after it.
- **Known** takes both cards of the row out of study as learned, for a word you know already. Learn no longer shows them, and they do not count against New cards a day.
- **Reset** makes both cards of the row new again: their progress and a Known mark are gone, and the row comes back to Learn as a new word.

Both marks apply to your current language, like the rest of the progress.

The button with rows next to the modes shows all rows as a list instead, one line each: the number with the flag of a flagged row, the words without transcriptions in the order of the columns, and how well the two cards are learned, from your language and to it, such as "58 / 12", or new or known. The list opens at the row shown last, and clicking or tapping a line shows that row in full. The button switches between the list and the row.

### Flagged

A flag is for a word you want to look at again, such as a hard or an interesting one. The flag over a card in Learn, over a row in Browse and over a row in Flagged flags the row or takes its flag off, for every language set as yours. It leaves the schedule alone: the row comes to Learn when its cards are due, as before.

Flagged lists the flagged rows, the latest flagged first, each as Browse shows it, without the example buttons. The row number shows the row in Browse, with its examples and the marks Known and Reset.

### Progress

- Each answer, each Known and Reset of Browse and each flag set or taken off is a line in a file in `.obsidian/plugins/grundform/study/`, one file per device and month, such as `desktop-k3j9x2-2026-11.jsonl`; [docs/design.md](docs/design.md#study) describes the lines. An answer keeps the time zone of the device, so the schedule stays the same when you travel to another time zone.
- The row that Browse shows goes into a file of the device in the same folder a second after the last move, such as `desktop-k3j9x2-browse.json`. When the study tab reads the answers, Browse moves to the row chosen latest on any device.
- Each device writes only its own files, so two devices never change the same file. The sync of the vault, such as iCloud Drive, copies the folder to the other devices; with a sync that leaves out `.obsidian`, each device keeps its own progress.
- The study tab reads the files of all devices when it opens, when it comes to the front, when Obsidian comes back to the foreground, when you open it again with the ribbon button or the command and when you press Learn, Browse or Flagged. A line under the bar counts the files of other devices that iCloud has not downloaded yet; their answers count once they arrive. On the iPhone, while iCloud keeps only a placeholder of this device's file of the month, an answer is not saved and a notice says so.
- The progress belongs to the dictionary note, the row number and your language. Another dictionary note chosen in the settings starts with its own progress. A note renamed or moved in Obsidian, or in a folder renamed or moved there, keeps its progress: the rename becomes a line of its own in the study folder, and the answers given under the old path count for the new one. A note renamed outside Obsidian, or while grundform is turned off, starts anew, and renaming it back brings the progress back. Corrections of a row keep its progress. Another language set as yours has progress of its own, and switching back brings back the old one; the flags stay, as they belong to the note and the row number alone. A row that gets another number starts anew, and a new row that takes the number of a deleted one, as the next saved row does after the last row is deleted, takes over its progress.
- To start over on every device, delete `.obsidian/plugins/grundform/study`, which also takes Browse back to the first row, for example in the Finder, where Cmd+Shift+. shows hidden folders. The sync removes it on the other devices.
- In a vault kept in git, the folder is ignored together with `.obsidian/plugins/grundform/`, as [Settings](#settings) suggests, so git neither keeps nor carries the progress.

## Requests, cost and cache

### Requests and cost

Every lookup that is not in the cache sends the word to the provider, and the German and French words of the card to Wiktionary. An example in the study tab that the device does not keep yet sends the words of the row to the provider.

On ten test words with several senses each, on 2026-11-01, _ablegen, aufhören, Zug, Bank, Leiter, passer, le temps, la règle, take off_ and _file_:

| Card languages                    | Median time | Average cost |
| --------------------------------- | ----------- | ------------ |
| French, German, English (default) | 17 s        | $0.006       |
| Russian, French, German, English  | 20 s        | $0.007       |

The Wiktionary check adds about a second.

### Cache

Cards of earlier lookups are kept in a cache on each device, so a repeated lookup opens at once and costs nothing.

- The footer of a card from the cache says "from cache" and offers Look up again, which asks the model anew and replaces the cached card, or removes it when the new card does not go into the cache.
- A card goes into the cache unless the model found no such word or the Wiktionary check failed.
- Changing the base URL, the model, the reasoning effort, the card languages or their order, the setting English, the setting Explanations, or whether you study from Russian makes grundform look the word up again; with Explanations set to your language, so does a change of Your language.
- The cache lives in the storage of Obsidian on the device, outside the vault, so it does not sync. It keeps up to 1000 cards and drops the oldest.
- Settings → grundform → Cache shows the number of cached cards and empties the cache with Clear cache.

## Development

The plugin is in `src/`:

- `main.ts` registers the commands, the context menu item and the link, loads the settings and sends HTTP requests through Obsidian;
- `languages.ts` lists the card languages with their flags and entry conventions;
- `prompt.ts` and `card.ts` hold the prompt and the JSON schema of the card, and `ai.ts` sends the request;
- `wiktionary.ts` checks the card against Wiktionary, and `lookup.ts` runs the request and the check;
- `card-cache.ts` keeps the cards of earlier lookups on the device;
- `card-view.ts` renders the card, and `modals.ts`, `dictionary-modals.ts` and `setup-modal.ts` hold the dialogs;
- `speech.ts` reads words aloud with the speech synthesis of the system;
- `examples.ts` asks the model for the example sentences of a row in the study tab and keeps them on the device;
- `dictionary.ts` parses the dictionary table and appends rows to its text, and `dictionary-note.ts` reads and writes the note in the vault;
- `study.ts` computes the study schedule from the answers with [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), `study-log.ts` keeps the answers, and `study-view.ts` is the study tab;
- `settings.ts` holds the settings and their tab, and `ui.ts` small helpers for building the card, the study tab, the dialogs and the settings.

Only `main.ts`, `dictionary-note.ts`, `settings.ts`, the dialogs, `study-log.ts` and `study-view.ts` use the Obsidian API. The other modules are plain TypeScript, so the prototype runs the same prompt, schema and request on Node.js. The design and the reasons behind it are in [docs/design.md](docs/design.md).

To build the plugin from source you need Node.js 24 or later:

1. Clone the repository and install the dependencies:

   ```bash
   git clone https://github.com/dersergioni/grundform.git
   cd grundform
   npm install
   ```

2. Copy the environment template and set `OBSIDIAN_VAULT` in `.env` to the absolute path of your vault; a path that starts with `~` does not work:

   ```bash
   cp .env.example .env
   ```

   `.env` serves the install script and the [prototype](#prototype). The plugin does not read it; its key goes into the settings.

3. Build the plugin and copy `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/grundform/` of the vault:

   ```bash
   npm run install-plugin
   ```

4. Enable grundform under Settings → Community plugins, as for an installed release.

Check the types, build the plugin into `dist/`, or build and install it:

```bash
npm run check
npm run build
npm run install-plugin
```

`npm run check` checks the plugin with `tsconfig.json`, against ES2021, which Obsidian on iOS 15 runs, and the DOM without Node.js types, and the prototype and the scripts with `tsconfig.node.json`.

Format the code and the documents with Prettier:

```bash
npm run format
```

A pushed tag such as `0.1.0`, equal to the version in `manifest.json`, makes GitHub build the plugin and draft a release with `main.js`, `manifest.json` and `styles.css`.

### Prototype

The command-line prototype in `prototype/` looks up words with the same prompt and schema and compares models. `lookup.ts` prints the card as the model gives it, without the Wiktionary check; `batch.ts` also checks it. The prototype runs on Node.js 24, which runs TypeScript files directly.

It reads its settings from `.env`:

- `XAI_API_KEY` and `OPENAI_API_KEY`; a key is needed only for the provider in use;
- `AI_MODEL`, the default model;
- `LANGUAGES`, the card languages in column order;
- `NATIVE`, the language studied from, by default the first of `LANGUAGES`; Russian gets a transcription and forms when it is not this language;
- `EXPLANATIONS`, `native` for the notes, the grammatical form and the glosses in the `NATIVE` language; English otherwise.

A model is written as `[provider/]name[:effort]`. The provider is `xai` or `openai` and defaults to `xai`. The effort after the colon is sent as `reasoning_effort`. Examples are `grok-4.3`, `grok-4.7:low` and `openai/gpt-6.1-terra:none`.

List the models available to a provider's key, `xai` by default:

```bash
node prototype/models.ts openai
```

Look up one word and print its card. `--lang` gives a language hint, `--model` overrides `AI_MODEL`, `--json` prints the card as JSON, and `--dry-run` prints the request without calling the API:

```bash
node prototype/lookup.ts ablegen
node prototype/lookup.ts bald --lang de --model grok-4.7:low
node prototype/lookup.ts ablegen --dry-run
```

Run test words on one or more models:

```bash
node prototype/batch.ts --model grok-4.7:low,openai/gpt-6.1-terra:none --out out/run-3
```

- The words come from `prototype/words.txt` or from the file given by `--words`: one word or phrase per line, optionally followed by a language hint such as `@de`; lines that start with `#` are comments.
- `--concurrency` sets how many requests run at once, 4 by default.
- Each model gets a folder in `out/`, or in the folder given by `--out`, with `report.md` and a JSON file per word that holds the card as the model gave it and as the Wiktionary check left it.
- `summary.md` in the output folder compares the models by failures, senses, senses with every language, the German and French transcriptions that Wiktionary confirmed, corrected or could not verify, the entries it corrected, latency and cost.
- xAI reports the cost of each request; for OpenAI models the cost comes from the price list in `prototype/prices.ts`.

## License

grundform is released under the [MIT License](LICENSE). The build includes [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), copyright Open Spaced Repetition, also under the MIT License. The Wiktionary content that the plugin fetches at run time is under the [Creative Commons Attribution-ShareAlike 4.0 license](https://creativecommons.org/licenses/by-sa/4.0/).
