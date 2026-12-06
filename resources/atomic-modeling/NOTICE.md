# Local atomic modeling resources

The ASE worker preserves standard extxyz calculator charges on Windows when ASE initial_charges is absent. RDKit drawing conversion is provided by `chemistry_worker.py`. The original worker's authors retain their rights.

The ASE tag range aligns with the editor. Drawing conversion preserves RDKit enhanced stereo groups and CXSMILES; unresolved query atoms/bonds are rejected by definite-molecule calculations rather than silently converted.

The release uses Python 3.13.9 (official Windows embeddable distribution) and the wheels in `requirements-windows-x64.txt`, including ASE 3.29.0, RDKit 2026.9.1, spglib 2.8.0 and pymatgen 2026.9.24. The release script verifies SHA-256 for the Python archive and every wheel. Package licenses are distributed with the embedded runtime.

Runtime sources: https://www.python.org/ftp/python/3.13.9/python-3.13.9-embed-amd64.zip and https://pypi.org/ . No system Python installation is changed. Native chemical operations are provided by the cited packages, not by SwiftUI or a macOS emulator.
