# FoleySet excerpts

Rez SFX distributes these excerpts under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). A copy of the [legal code](CC-BY-4.0.txt) is included. Keep the credits when publishing anything that uses them. The CLI and MCP write them alongside exported audio.

## Credit

**FoleySet** by Sunshiyu Wang and Alexander Lerch (2026), [Zenodo release](https://doi.org/10.5281/zenodo.20735877). Individual Freesound contributors and the link for each original are recorded in [index.json](index.json). Each excerpt retains its original dataset filename. The [paper](https://arxiv.org/abs/2606.25980) describes the selection and annotation process. The project uses the authors’ [metadata at a fixed revision](https://github.com/WangSun725/FoleySet-A-Multi-Level-Human-Annotated-Foley-Sound-Dataset/blob/cf5026af0510464988e5a0db478f5531cf491950/metadata/foleyset_metadata.csv).

The producers describe their original Freesound input as CC0. The distributed dataset has a CC BY 4.0 license. Rez SFX treats all of these excerpts as attribution-required, including after conversion or mixing.

## Changes

Rez SFX selected excerpts, removed excess edge silence, applied short fades, adjusted gain, encoded 44.1 kHz mono Ogg Vorbis and created descriptive titles and search tags. The action and single or multiple event label come from the annotations. Surface and shoe details are hints from the parent recording. Contradictory groups of surface or shoe tags are omitted. Listen before choosing a close match.

The [builder](../../tools/build-foleyset.py) checks the archive and annotation table, skips source notes with usage conflicts and Freesound IDs already selected for the field bank, then excludes repeated PCM and technical rejects. A different encode of a shared source can still be acoustically similar. The original clip digest and the packaged file digest are recorded separately.

To reproduce this selection with Python 3.11+, NumPy and SoundFile, run `python tools/build-foleyset.py ../rezsfx-cache` from the root. Allow about 3 GB for the input archive and rendered files. The ID prefix `fs-` names the dataset excerpt, independent of the numeric ID in the Freesound URL.
