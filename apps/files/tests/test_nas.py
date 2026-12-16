"""Integration check against the (simulated) NAS, inside a container with the per-dataset
mounts. Skipped unless NAS_TEST=1:

    bin/sim app apps/files run --rm test
"""
import errno
import os
import uuid

import pytest

from visis_files import open_store
from visis_files.local import LocalStore
from visis_files.names import TEMP_PREFIX

pytestmark = pytest.mark.skipif(os.environ.get("NAS_TEST") != "1", reason="needs the NAS / sim (NAS_TEST=1)")

V = "/mnt/tank/visiokom"


@pytest.fixture(params=["local", "service"])
def store(request):
    if request.param == "service" and not os.environ.get("VISIS_FILES", "").startswith("http"):
        pytest.skip("VISIS_FILES does not point at the service")
    s = LocalStore([V]) if request.param == "local" else open_store()
    tag = f"nas-test-{uuid.uuid4().hex[:8]}"
    yield s, tag
    for p in (f"{V}/inbox/operator/{tag}", f"{V}/jobs/{tag}", f"{V}/hotfolders/digital/{tag}"):
        if s.exists(p):
            s.delete(p, recursive=True)


def test_datasets_are_separate_filesystems():
    a, b = f"{V}/inbox/operator/.exdev-probe-{os.getpid()}", f"{V}/jobs/.exdev-probe-{os.getpid()}"
    open(a, "w").close()
    try:
        with pytest.raises(OSError) as e:
            os.rename(a, b)
        assert e.value.errno == errno.EXDEV
    finally:
        os.unlink(a)


def test_move_and_copy_across_datasets(store):
    s, tag = store
    src = f"{V}/inbox/operator/{tag}"
    s.write(f"{src}/front.pdf", b"%PDF front")
    s.write(f"{src}/sub/back.pdf", b"%PDF back")
    s.move(f"{src}/front.pdf", f"{V}/jobs/{tag}/front.pdf")                 # file across datasets
    s.move(src, f"{V}/jobs/{tag}/rest")                                     # tree across datasets
    s.copy(f"{V}/jobs/{tag}/front.pdf", f"{V}/hotfolders/digital/{tag}/front.pdf")
    assert s.read_bytes(f"{V}/jobs/{tag}/rest/sub/back.pdf") == b"%PDF back"
    assert s.read_bytes(f"{V}/hotfolders/digital/{tag}/front.pdf") == b"%PDF front"
    assert not s.exists(src)
    junk = [n for d, ds, fs in os.walk(V) for n in ds + fs if n.startswith(TEMP_PREFIX)]
    assert junk == []


def test_written_files_are_group_writable(store):
    """Operators (group visiokom over SMB) must be able to change what the service wrote."""
    s, tag = store
    s.write(f"{V}/jobs/{tag}/a.pdf", b"x")
    mode = os.stat(f"{V}/jobs/{tag}/a.pdf").st_mode
    assert mode & 0o020, oct(mode)
