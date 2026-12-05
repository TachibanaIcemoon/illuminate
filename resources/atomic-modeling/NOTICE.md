# Local atomic modeling resources

The ASE worker preserves standard extxyz calculator charges on Windows when ASE initial_charges is absent. RDKit drawing conversion is provided by `chemistry_worker.py`. The original worker's authors retain their rights.

The ASE tag range aligns with the editor. Drawing conversion preserves RDKit enhanced stereo groups and CXSMILES; unresolved query atoms/bonds are rejected by definite-molecule calculations rather than silently converted.

The neighboring `atomic-runtime` directory contains Python 3.13.9 (official Windows embeddable distribution) and locally installed scientific wheels: ASE 3.29.0, RDKit 2026.9.1, spglib 2.8.0, pymatgen 2026.9.24 and their dependencies. Version details and file provenance are retained in `atomic-runtime/install-manifest.json`; package licenses remain in the installed distribution metadata. The upstream requirements lock is preserved for reference; Windows wheel versions differ where required for Python 3.13.

Runtime sources: https://www.python.org/ftp/python/3.13.9/python-3.13.9-embed-amd64.zip and https://pypi.org/ . No system Python installation is changed. Native chemical operations are provided by the cited packages, not by SwiftUI or a macOS emulator.
