cmake_minimum_required(VERSION 3.20)
project(cockpitcast_encoder CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# Static runtime: nothing extra to install on the sim PC.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
add_compile_options(/W4 /utf-8)
add_compile_definitions(UNICODE _UNICODE)

# Video for devices on the network: encodes a glass display as H.264 on the graphics card, from the shared
# textures the capture DLL publishes (capture/src/localshare.h). Uses only parts of Windows (Direct3D 11,
# Media Foundation with the card's own hardware encoder).
add_executable(cockpitcast-encoder src/encoder.cpp)
target_link_libraries(cockpitcast-encoder PRIVATE d3d11 dxgi mfplat mfuuid mf strmiids ole32 oleaut32)
