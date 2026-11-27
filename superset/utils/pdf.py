# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

import logging
import subprocess
import tempfile
from io import BytesIO
from pathlib import Path

from flask import current_app

from superset.commands.report.exceptions import ReportSchedulePdfFailedError

logger = logging.getLogger(__name__)

# LibreOffice's defaults JPEG-compress images at 90% and downsample them to
# 300 DPI, which blurs chart text. Keep the PNGs byte-for-byte instead.
# JSON filter options need LibreOffice >= 7.4.
DOCX_TO_PDF_FILTER = (
    "pdf:writer_pdf_Export:{"
    '"UseLosslessCompression":{"type":"boolean","value":"true"},'
    '"ReduceImageResolution":{"type":"boolean","value":"false"}'
    "}"
)


# The report is laid out as one long page (word_export). Its content height
# depends on the charts, so it is measured by rendering a page this tall to PNG.
FIT_PROBE_PAGE_HEIGHT_CM = 500
FIT_BOTTOM_PADDING_CM = 0.5


def _run_soffice(tmp: str, convert_to: str, source: Path) -> Path:
    soffice = current_app.config.get("WORD_EXPORT_SOFFICE_BINARY", "soffice")
    # A private profile per call: soffice refuses to start a second
    # instance on a shared profile, so concurrent workers would collide.
    profile = Path(tmp, "profile").as_uri()
    result = subprocess.run(  # noqa: S603
        [
            soffice,
            f"-env:UserInstallation={profile}",
            "--headless",
            "--norestore",
            "--convert-to",
            convert_to,
            "--outdir",
            tmp,
            str(source),
        ],
        capture_output=True,
        timeout=current_app.config.get("WORD_EXPORT_SOFFICE_TIMEOUT", 600),
        check=False,
    )
    target = source.with_suffix("." + convert_to.split(":", 1)[0])
    if result.returncode != 0 or not target.exists():
        raise RuntimeError(
            f"{soffice} failed converting {source.name} to {target.suffix} "
            f"(exit {result.returncode}): "
            f"{result.stderr.decode(errors='replace')[-500:]}"
        )
    return target


def _fit_single_page(docx: bytes, tmp: str) -> bytes:
    """Shrink the page to the content so the PDF is exactly one page.

    A fixed height either splits the report across pages (tables cut in
    half) or leaves a long blank tail.
    """
    # pylint: disable=import-outside-toplevel
    from docx import Document
    from docx.shared import Cm
    from PIL import ImageOps

    doc = Document(BytesIO(docx))
    if len(doc.sections) != 1:
        # every section starts a new page; the probe only sees the first
        return docx

    section = doc.sections[0]
    section.page_height = Cm(FIT_PROBE_PAGE_HEIGHT_CM)
    probe = Path(tmp, "probe.docx")
    doc.save(probe)

    with Image.open(_run_soffice(tmp, "png", probe)) as image:
        bbox = ImageOps.invert(image.convert("L")).getbbox()
        if not bbox:
            return docx
        content_cm = bbox[3] / image.height * FIT_PROBE_PAGE_HEIGHT_CM

    if content_cm >= FIT_PROBE_PAGE_HEIGHT_CM - 1:
        logger.warning("Report taller than %scm, keeping it paged", content_cm)
        return docx

    section.page_height = (
        Cm(content_cm + FIT_BOTTOM_PADDING_CM) + section.bottom_margin
    )
    output = BytesIO()
    doc.save(output)
    return output.getvalue()


def convert_docx_to_pdf(docx: bytes) -> bytes:
    with tempfile.TemporaryDirectory(prefix="docx2pdf_") as tmp:
        source = Path(tmp, "report.docx")
        source.write_bytes(_fit_single_page(docx, tmp))
        return _run_soffice(tmp, DOCX_TO_PDF_FILTER, source).read_bytes()


try:
    from PIL import Image
except ModuleNotFoundError:
    logger.info("No PIL installation found")


def build_pdf_from_screenshots(snapshots: list[bytes]) -> bytes:
    images = []

    for snap in snapshots:
        img = Image.open(BytesIO(snap))
        if img.mode == "RGBA":
            img = img.convert("RGB")
        images.append(img)
    logger.info("building pdf")
    try:
        new_pdf = BytesIO()
        images[0].save(new_pdf, "PDF", save_all=True, append_images=images[1:])
        new_pdf.seek(0)
    except Exception as ex:
        raise ReportSchedulePdfFailedError(
            f"Failed converting screenshots to pdf {str(ex)}"
        ) from ex

    return new_pdf.read()
