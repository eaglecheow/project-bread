# English and Chinese church terms

Use these translations to check sermon vocabulary. The tables cite PDF pages, counting the cover as page 1. The wording can vary with the sentence. For example, the books use both 基督的身体 on its own and 基督身体 in 基督身体的实际.

In Bread, choose **Add HWMR terms** in the [meeting glossary](../README.md#use-the-meeting-glossary). The [preset](../site/hwmr.mjs) contains 203 bilingual pairs, 22 English corrections, and 27 Chinese corrections. Each bilingual pair counts once toward the 300-pair limit.

**Live + translate** uses the entries you save that exactly match the preset. Bread sends OpenAI bilingual terms for speech recognition and translation. Bread applies the saved preset corrections to English, Simplified Chinese and Traditional Chinese captions, including Mandarin speech that needs no translation. Custom entries, edited pairs and the 20 optional corrections outside the preset apply only to Realtime Translate.

In **Realtime Translate**, **Bilingual terms** uses `English = 简体中文`. When a caption contains a term in the other language, Bread can supply its equivalent. For example, `church life = 召会生活` works in either direction. Some phrases have more than one equivalent. Both 神长子 and 神的长子 appear for “firstborn Son of God”. Bread keeps the English phrase in Chinese captions when both alternatives are present. To choose one, remove the other line or enter a correction in **Chinese captions**.

**English captions** and **Chinese captions** use `caption text = preferred wording`. For example, `教会生活 = 召会生活` keeps the verb in `教会我们` intact. The captions on the left are suggested variants. Check them against a live sample before a meeting.

## Recurring terms in 104 HWMR volumes

The [bilingual vocabulary table](hwmr-vocabulary.tsv) lists all 203 pairs, their coverage by year, and an example PDF page for each pair. Bread applies only the entries the host saves with the meeting code.

| English | 简体中文 | Volumes out of 104 | Years out of 16 | Example PDF page |
| --- | --- | ---: | ---: | --- |
| Lord Jesus | 主耶稣 | 104 | 16 | JST 9 |
| Body of Christ | 基督的身体 | 104 | 16 | JST 19 |
| Triune God | 三一神 | 104 | 16 | JST 2 |
| life-giving Spirit | 赐生命的灵 | 104 | 16 | JST 43 |
| church life | 召会生活 | 103 | 16 | JST 16 |
| God’s economy | 神的经纶 | 99 | 16 | JST 26 |
| Lord’s recovery | 主的恢复 | 94 | 16 | IMDBC 7 |
| life supply | 生命的供应 | 90 | 16 | JST 26 |
| God’s eternal purpose | 神永远的定旨 | 76 | 16 | JST 2 |
| mingled spirit | 调和的灵 | 66 | 16 | IMDBC 47 |
| organic union | 生机的联结 | 55 | 16 | JST 13 |
| reality of the Body of Christ | 基督身体的实际 | 51 | 16 | IMDBC 8 |
| building up of the Body of Christ | 基督身体的建造 | 39 | 16 | IMDBC 60 |

See the [2026 edition key](#holy-word-for-morning-revival-2026-editions) below. The table counts each volume once when both phrases occur on the same PDF page. This measures how widely the wording occurs. A page can contain several sentences, and a phrase can appear inside a longer expression. The counts do not establish a translation in every context or measure caption errors.

### Choosing a correction

**Add HWMR terms** includes these two corrections.

- `lord jesus = Lord Jesus` covers the shorter name in all 104 volumes. The existing longer rule still produces `Lord Jesus Christ` when the next word arrives.
- `基督的身体的建造 = 基督身体的建造` uses the wording on IMDBC page 60. The Chinese phrase occurs in 47 volumes. In 39 of those volumes, the English phrase in the table appears on the same page. The shorter expression `基督的身体` stays intact.

Keep specific phrases in the editor. The readings distinguish *the Spirit of reality* from *the mingled spirit*. A rule such as `spirit = Spirit` would capitalize both. A general rule for 教会 would also change book titles such as 《教会祷告的职事》.

### Optional corrections for a meeting

The full preset leaves 48 slots. All 20 optional corrections below fit alongside it. Paste each line into its matching caption field. The counts below refer to the preferred wording on the right in that language alone. Straight and curly apostrophes count together in the analysis. The caption fields treat them separately.

| English captions | Volumes out of 104 | Example PDF page |
| --- | ---: | --- |
| `jesus christ = Jesus Christ` | 103 | JST 7 |
| `christ jesus = Christ Jesus` | 99 | JST 7 |
| `gospel of john = Gospel of John` | 87 | JST 122 |
| `holy of holies = Holy of Holies` | 63 | JST 24 |
| `firstborn son of god = firstborn Son of God` | 59 | JST 118 |
| `spirit of jesus christ = Spirit of Jesus Christ` | 53 | JST 20 |
| `god-man = God-man` | 90 | JST 7 |
| `god-men = God-men` | 66 | JST 19 |
| `pray read = pray-read` | 48 | JST 94 |
| `god's eternal economy = God's eternal economy` | 80 | JST 178 |
| `god’s eternal economy = God’s eternal economy` | 80 | JST 178 |
| `god's new testament economy = God's New Testament economy` | 89 | JST 21 |
| `god’s new testament economy = God’s New Testament economy` | 89 | JST 21 |

| Chinese captions | Volumes out of 104 | Example PDF page |
| --- | ---: | --- |
| `教会的聚会 = 召会的聚会` | 51 | JST 104 |
| `教会时代 = 召会时代` | 41 | ITEROS 82 |
| `教会的事奉 = 召会的事奉` | 31 | March 2026 elders training 67 |
| `教会的生活 = 召会的生活` | 24 | April 2025 elders training 167 |
| `宇宙教会 = 宇宙召会` | 17 | March 2026 elders training 47 |
| `神新约的经济 = 神新约的经纶` | 81 | JST 81 |
| `神永恒的定旨 = 神永远的定旨` | 81 | JST 2 |

### How the volumes were counted

The 2011 to 2026 collection contains 170 PDFs. Grouping them by year and event left 105 topics. We used one daily-reading volume per topic and set aside 65 overlapping files, mostly editions in the other Chinese script. The December 2024 topic had only an outline with Scripture references. That left 104 volumes and 17,537 PDF pages.

The search used whole English words without regard to case. It normalized apostrophes, line breaks and Chinese spacing, and converted Traditional Chinese to Simplified Chinese. When a PDF had missing text mappings, the analysis used embedded font data to recover the text. The English columns in two 2011 volumes required optical character recognition. Some text may still be missing or misread. The year columns use the archive year. Each cell counts volumes with a same-page match.

## Additional phrases from Morning Watch

The Church in New York City publishes [expanded weekly readings](https://www.churchinnyc.org/morning-watch/) in separate English and Chinese PDFs. The 2024 to 2026 posts yielded 155 distinct weekly pairs after removing duplicate links and checking the Monday dates inside the files.

The count shows how many weeks contain both phrases in their respective PDFs. Each week counts once. English matches ignore case and use whole words. Chinese matches ignore spaces and line breaks. The linked examples show the phrases in context. The counts do not measure caption errors.

| English | 简体中文 | Weeks out of 155 | English PDF | Chinese PDF |
| --- | --- | ---: | --- | --- |
| Lord Jesus Christ | 主耶稣基督 | 98 | [p. 2](https://www.churchinnyc.org/wp-content/uploads/2026/12/20261221_JST_WK11_EXP.pdf#page=2) | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/12/20261221-ExpMW-CHN.pdf#page=1) |
| Spirit of God | 神的灵 | 51 | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/12/20261221_JST_WK11_EXP.pdf#page=1) | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/12/20261221-ExpMW-CHN.pdf#page=1) |
| Spirit of life | 生命之灵 | 17 | [p. 6](https://www.churchinnyc.org/wp-content/uploads/2026/09/20260914_English_EXP.pdf#page=6) | [p. 6](https://www.churchinnyc.org/wp-content/uploads/2026/09/20260914_Chinese_Exp-1.pdf#page=6) |
| Spirit of Christ | 基督的灵 | 14 | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/09/20260921_English_EXP.pdf#page=1) | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/09/20260921_Chinese_Exp.pdf#page=1) |
| seven churches | 七个召会 | 14 | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/12/20261221_JST_WK11_EXP.pdf#page=1) | [p. 1](https://www.churchinnyc.org/wp-content/uploads/2026/12/20261221-ExpMW-CHN.pdf#page=1) |
| church meetings | 召会聚会 | 6 | [p. 4](https://www.churchinnyc.org/wp-content/uploads/2026/11/20261109_English_EXP.pdf#page=4) | [p. 4](https://www.churchinnyc.org/wp-content/uploads/2026/11/20261109-Chinese_Exp.pdf#page=4) |
| ground of the church | 召会的立场 | 4 | [p. 6](https://www.churchinnyc.org/wp-content/uploads/2026/07/20260727_English_EXP.pdf#page=6) | [p. 5](https://www.churchinnyc.org/wp-content/uploads/2026/07/20260727_Chinese_Exp.pdf#page=5) |

Bread capitalizes the first four English phrases. The last three suggestions change 教会 to 召会 only within the listed Chinese phrases. The existing rule for 神的教会 already covers 活神的教会.

## Holy Word for Morning Revival, 2026 editions

| PDF | 2026 edition |
| --- | --- |
| ITEROS | September International Training for Elders and Responsible Ones, *The God of Abraham, Isaac, and Jacob* |
| JST | June Semiannual Training, *The Believers (1)* |
| IMDBC | International Memorial Day Blending Conference, *The Great Need for a New Revival* |

### The church and the Body

| English | 简体中文 | PDF page |
| --- | --- | --- |
| the church | 召会 | ITEROS 7 |
| church life | 召会生活 | JST 138 |
| local churches | 地方召会 | IMDBC 60 |
| all the churches | 众召会 | IMDBC 23 |
| the church of God | 神的召会 | JST 23 |
| the building up of the church | 建造召会 | JST 101 |
| the building of the church | 召会的建造 | ITEROS 143 |
| the Body of Christ | 基督的身体 | JST 117 |
| the reality of the Body of Christ | 基督身体的实际 | IMDBC 46 |
| the building up of the Body of Christ | 基督身体的建造 | IMDBC 60 |
| the house of God | 神的家 | ITEROS 121 |
| the saints | 圣徒 | JST 256 |
| the believers | 信徒 | IMDBC 24 |
| the new man | 新人 | JST 18 |

### God and His economy

| English | 简体中文 | PDF page |
| --- | --- | --- |
| the Triune God | 三一神 | ITEROS 7 |
| Divine Trinity | 神圣的三一 | ITEROS 180 |
| the processed Triune God | 经过过程之三一神 | ITEROS 32 |
| God’s economy | 神的经纶 | IMDBC 46 |
| God’s eternal economy | 神永远的经纶 | IMDBC 15 |
| the divine dispensing | 神圣的分赐 | JST 149 |
| the divine fellowship | 神圣的交通 | JST 138 |
| the divine life | 神圣生命 | ITEROS 149 |
| the divine nature | 神圣性情 | ITEROS 149 |
| the high peak of the divine revelation | 神圣启示的高峰 | IMDBC 29 |
| God’s building | 神的建造 | JST 219 |
| the Israel of God | 神的以色列 | ITEROS 7 |
| the good land | 美地 | ITEROS 73 |

### Christ and the Spirit

| English | 简体中文 | PDF page |
| --- | --- | --- |
| the all-inclusive Christ | 包罗万有的基督 | ITEROS 25 |
| the God-man | 神人 | JST 113 |
| God-men | 神人 | ITEROS 82 |
| God-man living | 神人的生活 | IMDBC 30 |
| the only begotten Son | 独生子 | JST 113 |
| the firstborn Son of God | 神长子 | JST 118 |
| the Holy Spirit | 圣灵 | JST 155 |
| the life-giving Spirit | 赐生命的灵 | IMDBC 7 |
| the all-inclusive Spirit | 包罗万有的灵 | ITEROS 25 |
| compound Spirit | 复合的灵 | ITEROS 32 |
| the Spirit of reality | 实际的灵 | IMDBC 46 |
| the discipline of the Holy Spirit | 圣灵的管治 | ITEROS 130 |
| the law of the Spirit of life | 生命之灵的律 | IMDBC 46 |
| the mingled spirit | 调和的灵 | IMDBC 47 |

### Salvation and Christian living

| English | 简体中文 | PDF page |
| --- | --- | --- |
| judicial redemption | 法理的救赎 | IMDBC 10 |
| organic salvation | 生机的拯救 | IMDBC 10 |
| pray-reading | 祷读 | JST 221 |
| the inner man | 里面的人 | JST 221 |
| the spirit of our mind | 心思的灵 | JST 17 |
| the tree of life | 生命树 | IMDBC 48 |
| the Lord’s recovery | 主的恢复 | IMDBC 7 |
| a new revival | 新的复兴 | IMDBC 46 |
| the overcomers | 得胜者 | IMDBC 71 |
| the kingdom of the heavens | 诸天之国 | IMDBC 71 |
| the New Jerusalem | 新耶路撒冷 | ITEROS 110 |
