// Trạm/jig ẩn dùng khi thiết bị chỉ gán tới Line hoặc Trạm (server tạo tự động): không hiển thị cho người dùng
export const HIDDEN_LOCATION_NAMES = ['UnsignedStation', 'UnsignedJig'];

export const isHiddenLocationName = (name) => HIDDEN_LOCATION_NAMES.includes(name);

// "Line 1-1 > Trạm A > Jig 3"; chuỗi rỗng nếu chưa gán vị trí
export const formatLocation = (item) =>
    [item.line_name, item.station_name, item.jig_name]
        .filter(name => name && !isHiddenLocationName(name))
        .join(' > ');
